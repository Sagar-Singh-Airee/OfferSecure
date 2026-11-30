import zlib from "node:zlib";
import {
  MAX_EXTRACTED_TEXT_CHARS,
  MAX_PDF_INFLATE_BYTES,
  MIN_READABLE_EXTRACTION_CHARS,
} from "../constants.js";
import { DomainError } from "../domain.js";

interface ExtractedDocument {
  text: string;
  method: string;
  readableLength: number;
}

const PDF_MAGIC = Buffer.from("%PDF-");
const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const JPEG_MAGIC = Buffer.from([0xff, 0xd8, 0xff]);

const FORBIDDEN_PDF_NAMES = new Set([
  "JavaScript",
  "JS",
  "Launch",
  "OpenAction",
  "AA",
  "SubmitForm",
  "ImportData",
  "Encrypt",
]);

function normalizePdfNameToken(rawName: string): string {
  return rawName.replace(/#([0-9a-fA-F]{2})/g, (_m, hex: string) =>
    String.fromCharCode(parseInt(hex, 16)),
  );
}

function hasForbiddenPdfName(sourceText: string): boolean {
  const nameRe = /\/([A-Za-z0-9#._+-]{2,64})(?![A-Za-z0-9#._+-])/g;
  let match: RegExpExecArray | null;
  while ((match = nameRe.exec(sourceText)) !== null) {
    if (FORBIDDEN_PDF_NAMES.has(normalizePdfNameToken(match[1]))) {
      return true;
    }
  }
  return false;
}

function containsForbiddenPdfFeatures(content: Buffer): boolean {
  if (hasForbiddenPdfName(content.toString("latin1"))) {
    return true;
  }
  const streamKeyword = Buffer.from("stream");
  const endStreamKeyword = Buffer.from("endstream");
  let cursor = 0;
  while (cursor < content.length) {
    const sIdx = content.indexOf(streamKeyword, cursor);
    if (sIdx === -1) break;
    const slice = resolvePdfStreamSlice(content, sIdx, streamKeyword.length, endStreamKeyword);
    if (!slice) {
      if (content.indexOf(endStreamKeyword, sIdx + streamKeyword.length) === -1) break;
      cursor = sIdx + streamKeyword.length;
      continue;
    }
    const dictWindow = content.subarray(Math.max(0, sIdx - 256), sIdx).toString("latin1");
    if (dictWindow.includes("/FlateDecode")) {
      const decoded = decodePdfStreamText(
        content.subarray(slice.dataStart, slice.dataEnd),
        dictWindow,
        MAX_PDF_INFLATE_BYTES,
      );
      if (decoded.usedFlate && hasForbiddenPdfName(decoded.text)) {
        return true;
      }
    }
    cursor = slice.nextCursor;
  }
  return false;
}

/**
 * Validates uploaded document size, magic-byte signature (PDF/PNG/JPEG),
 * and rejects active PDF actions (including #XX-escaped names and compressed object streams) or encrypted containers.
 */
export function validateUpload(content: Buffer, maxBytes: number): { content: Buffer; mediaType: string } {
  if (!content || content.length === 0 || content.length > maxBytes) {
    throw new DomainError(413, "Invalid upload", "File must be between 1 byte and 5 MB.");
  }
  if (content.subarray(0, PDF_MAGIC.length).equals(PDF_MAGIC)) {
    if (containsForbiddenPdfFeatures(content)) {
      throw new DomainError(422, "Invalid upload", "Active or encrypted PDFs are not accepted.");
    }
    return { content, mediaType: "application/pdf" };
  }
  if (content.subarray(0, PNG_MAGIC.length).equals(PNG_MAGIC)) {
    return { content, mediaType: "image/png" };
  }
  if (content.subarray(0, JPEG_MAGIC.length).equals(JPEG_MAGIC)) {
    return { content, mediaType: "image/jpeg" };
  }
  throw new DomainError(415, "Invalid upload", "Only PDF, PNG, and JPEG files are accepted.");
}

function unescapePdfLiteral(raw: string): string {
  return raw
    .replace(/\\([0-7]{1,3})/g, (_m, oct: string) => String.fromCharCode(parseInt(oct, 8)))
    .replace(/\\n/g, "\n")
    .replace(/\\r/g, "\r")
    .replace(/\\t/g, "\t")
    .replace(/\\([()\\])/g, "$1");
}

function decodePdfHexString(hex: string): string {
  const cleaned = hex.replace(/\s+/g, "");
  if (!cleaned || cleaned.length % 2 !== 0 || !/^[0-9a-fA-F]+$/.test(cleaned)) {
    return "";
  }
  const buf = Buffer.from(cleaned, "hex");
  // Handle BOM-marked UTF-16BE strings emitted by modern PDF producers
  if (buf.length >= 2 && buf[0] === 0xfe && buf[1] === 0xff) {
    let out = "";
    for (let i = 2; i + 1 < buf.length; i += 2) {
      out += String.fromCharCode((buf[i] << 8) | buf[i + 1]);
    }
    return out;
  }
  return buf.toString("latin1");
}

function extractPdfOperators(streamText: string): string[] {
  const segments: string[] = [];
  const tjRe = /\(([^()\\]*(?:\\.[^()\\]*)*)\)\s*(?:Tj|'|")/g;
  let match: RegExpExecArray | null;
  while ((match = tjRe.exec(streamText)) !== null) {
    const val = unescapePdfLiteral(match[1]).trim();
    if (val) segments.push(val);
  }

  const hexTjRe = /<([0-9a-fA-F\s]+)>\s*(?:Tj|'|")/g;
  while ((match = hexTjRe.exec(streamText)) !== null) {
    const val = decodePdfHexString(match[1]).trim();
    if (val) segments.push(val);
  }

  const tjArrayRe = /\[((?:[^[\]]|\n)*?)\]\s*TJ/g;
  while ((match = tjArrayRe.exec(streamText)) !== null) {
    const inner = match[1];
    const parts: string[] = [];
    const tokenRe = /\(([^()\\]*(?:\\.[^()\\]*)*)\)|<([0-9a-fA-F\s]+)>/g;
    let tok: RegExpExecArray | null;
    while ((tok = tokenRe.exec(inner)) !== null) {
      if (tok[1] !== undefined) {
        parts.push(unescapePdfLiteral(tok[1]));
      } else if (tok[2] !== undefined) {
        parts.push(decodePdfHexString(tok[2]));
      }
    }
    const joined = parts.join("").trim();
    if (joined) segments.push(joined);
  }
  return segments;
}

function resolvePdfStreamSlice(
  content: Buffer,
  streamKeywordIdx: number,
  streamKeywordLen: number,
  endStreamKeyword: Buffer,
): { dataStart: number; dataEnd: number; nextCursor: number } | null {
  let dataStart = streamKeywordIdx + streamKeywordLen;
  if (content[dataStart] === 0x0d && content[dataStart + 1] === 0x0a) {
    dataStart += 2;
  } else if (content[dataStart] === 0x0a || content[dataStart] === 0x0d) {
    dataStart += 1;
  } else {
    return null;
  }

  const endIdx = content.indexOf(endStreamKeyword, dataStart);
  if (endIdx === -1) {
    return null;
  }

  let dataEnd = endIdx;
  if (dataEnd > dataStart && content[dataEnd - 1] === 0x0a) dataEnd -= 1;
  if (dataEnd > dataStart && content[dataEnd - 1] === 0x0d) dataEnd -= 1;

  return {
    dataStart,
    dataEnd,
    nextCursor: endIdx + endStreamKeyword.length,
  };
}

function decodePdfStreamText(
  rawStream: Buffer,
  dictWindow: string,
  maxInflate: number,
): { text: string; usedFlate: boolean } {
  const shouldInflate =
    dictWindow.includes("/FlateDecode") && rawStream.length > 0 && rawStream.length <= maxInflate;
  if (!shouldInflate) {
    return { text: rawStream.toString("latin1"), usedFlate: false };
  }
  try {
    return {
      text: zlib.inflateSync(rawStream, { maxOutputLength: maxInflate }).toString("latin1"),
      usedFlate: true,
    };
  } catch {
    // Some PDF generators omit the 2-byte zlib header; fall back to raw deflate before giving up
    try {
      return {
        text: zlib.inflateRawSync(rawStream, { maxOutputLength: maxInflate }).toString("latin1"),
        usedFlate: true,
      };
    } catch {
      return { text: rawStream.toString("latin1"), usedFlate: false };
    }
  }
}

function buildPlainPdfFallback(rawUtf8: string, maxTotalText: number): ExtractedDocument {
  const plainLines = rawUtf8
    .split(/\r?\n/)
    .filter(
      (line) =>
        line.trim().length > 0 &&
        !line.startsWith("%PDF-") &&
        !line.startsWith("xref") &&
        !line.startsWith("trailer") &&
        !line.startsWith("startxref") &&
        !/^\d{10}\s+\d{5}\s+[nf]/.test(line),
    )
    .join("\n")
    .slice(0, maxTotalText);

  return {
    text: plainLines || rawUtf8.slice(0, maxTotalText),
    method: "pdf-plain-fallback",
    readableLength: plainLines.replace(/\s+/g, "").length,
  };
}

function extractPdfText(content: Buffer): ExtractedDocument {
  // Guard zlib decompression against zip bombs via bounded output size
  const extractedLines: string[] = [];
  let usedFlate = false;

  const streamKeyword = Buffer.from("stream");
  const endStreamKeyword = Buffer.from("endstream");
  let cursor = 0;

  while (cursor < content.length) {
    const sIdx = content.indexOf(streamKeyword, cursor);
    if (sIdx === -1) break;
    const slice = resolvePdfStreamSlice(content, sIdx, streamKeyword.length, endStreamKeyword);
    if (!slice) {
      if (content.indexOf(endStreamKeyword, sIdx + streamKeyword.length) === -1) break;
      cursor = sIdx + streamKeyword.length;
      continue;
    }

    const dictWindow = content.subarray(Math.max(0, sIdx - 256), sIdx).toString("latin1");
    const decoded = decodePdfStreamText(
      content.subarray(slice.dataStart, slice.dataEnd),
      dictWindow,
      MAX_PDF_INFLATE_BYTES,
    );
    usedFlate = usedFlate || decoded.usedFlate;
    extractedLines.push(...extractPdfOperators(decoded.text));
    cursor = slice.nextCursor;
  }

  const rawUtf8 = content.toString("utf8");
  const combined = Array.from(new Set([...extractedLines, ...extractPdfOperators(rawUtf8)]))
    .join("\n")
    .slice(0, MAX_EXTRACTED_TEXT_CHARS);

  if (combined.length > 0) {
    const fallbackLines = rawUtf8
      .split(/\r?\n/)
      .filter((line) => !line.startsWith("%") && !/^\d+\s+\d+\s+obj/.test(line) && !line.includes("stream"))
      .join("\n");
    const finalText =
      combined.length >= MIN_READABLE_EXTRACTION_CHARS ? combined : `${fallbackLines}\n${combined}`.trim();
    return {
      text: finalText.slice(0, MAX_EXTRACTED_TEXT_CHARS),
      method: usedFlate ? "pdf-flate-operators" : "pdf-text-operators",
      readableLength: finalText.replace(/\s+/g, "").length,
    };
  }

  return buildPlainPdfFallback(rawUtf8, MAX_EXTRACTED_TEXT_CHARS);
}

function extractPngText(content: Buffer): ExtractedDocument {
  const chunks: string[] = [];
  let offset = 8; // skip 8-byte PNG signature
  while (offset + 12 <= content.length) {
    const length = content.readUInt32BE(offset);
    const type = content.subarray(offset + 4, offset + 8).toString("ascii");
    const dataStart = offset + 8;
    const dataEnd = dataStart + length;
    if (dataEnd + 4 > content.length) break;
    const payload = content.subarray(dataStart, dataEnd);
    if (type === "tEXt" || type === "iTXt") {
      chunks.push(payload.toString("utf8").replace(/\0+/g, ": ").trim());
    } else if (type === "zTXt") {
      const nullIdx = payload.indexOf(0);
      if (nullIdx !== -1 && payload.length > nullIdx + 2) {
        const key = payload.subarray(0, nullIdx).toString("latin1");
        try {
          const val = zlib.inflateSync(payload.subarray(nullIdx + 2), { maxOutputLength: 262_144 }).toString("utf8");
          chunks.push(`${key}: ${val}`);
        } catch {
          // Ignore malformed compressed PNG text chunks
        }
      }
    }
    offset = dataEnd + 4;
  }
  const text = chunks.filter(Boolean).join("\n");
  return {
    text,
    method: "png-text-chunks",
    readableLength: text.replace(/\s+/g, "").length,
  };
}

/**
 * Extracts machine-readable text from PDF streams (including FlateDecode),
 * PNG metadata chunks (tEXt/iTXt/zTXt), or JPEG embedded printable strings.
 */
export function extractOfferText(content: Buffer, mediaType: string): ExtractedDocument {
  if (mediaType === "application/pdf") {
    return extractPdfText(content);
  }
  if (mediaType === "image/png") {
    return extractPngText(content);
  }
  const asciiMatches = content.toString("latin1").match(/[A-Za-z0-9@._:,+\-\s₹$€£/]{8,}/g) ?? [];
  const filtered = asciiMatches
    .map((s) => s.trim())
    .filter((s) => /[A-Za-z]{3,}/.test(s) && !/^(?:Exif|JFIF|Adobe|Photoshop|http:\/\/ns\.adobe)/.test(s))
    .slice(0, 60)
    .join("\n");
  return {
    text: filtered,
    method: "jpeg-metadata",
    readableLength: filtered.replace(/\s+/g, "").length,
  };
}
