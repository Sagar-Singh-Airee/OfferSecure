import { DomainError } from "./domain.js";

function pdfEscape(text: string): string {
  return text.replace(/[^\x20-\x7e]/g, "?").replace(/\\/g, "\\\\").replace(/\(/g, "\\(").replace(/\)/g, "\\)");
}

function escapeXml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/"/g, "&quot;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

/**
 * Renders a self-contained single-page PDF 1.4 verification record using standard Type1 Helvetica
 * and exact byte-offset xref indexing without external binary dependencies.
 */
export function renderOfferPdf(params: {
  companyName: string;
  title: string;
  currency: string;
  baseMinor: number;
  publicId: string;
  issuedAt: string;
  verifyUrl: string;
  status: string;
}): Buffer {
  const major = (params.baseMinor / 100).toLocaleString("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  const lines = [
    "BT /F1 18 Tf 54 740 Td (OfferSecure Verified Offer Record) Tj ET",
    `BT /F1 11 Tf 54 714 Td (${pdfEscape("Issuing Organization: " + params.companyName)}) Tj ET`,
    `BT /F1 11 Tf 54 694 Td (${pdfEscape("Position / Title: " + params.title)}) Tj ET`,
    `BT /F1 11 Tf 54 674 Td (${pdfEscape(`Base Compensation: ${params.currency} ${major}`)}) Tj ET`,
    `BT /F1 11 Tf 54 654 Td (${pdfEscape("Issued Date: " + params.issuedAt)}) Tj ET`,
    `BT /F1 11 Tf 54 634 Td (${pdfEscape("Offer Status: " + params.status)}) Tj ET`,
    `BT /F1 11 Tf 54 614 Td (${pdfEscape("Public Verification ID: " + params.publicId)}) Tj ET`,
    `BT /F1 10 Tf 54 584 Td (${pdfEscape("Verify authenticity at: " + params.verifyUrl)}) Tj ET`,
    "BT /F1 9 Tf 54 550 Td (Note: Ed25519 signature proves document integrity and company issuance, not employer intent.) Tj ET",
  ];
  const stream = Buffer.from(lines.join("\n"), "ascii");
  const objects = [
    Buffer.from("1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n", "ascii"),
    Buffer.from("2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n", "ascii"),
    Buffer.from(
      "3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>\nendobj\n",
      "ascii",
    ),
    Buffer.from("4 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n", "ascii"),
    Buffer.concat([
      Buffer.from(`5 0 obj\n<< /Length ${stream.length} >>\nstream\n`, "ascii"),
      stream,
      Buffer.from("\nendstream\nendobj\n", "ascii"),
    ]),
  ];

  const chunks: Buffer[] = [Buffer.from("%PDF-1.4\n", "ascii")];
  let cursor = chunks[0].length;
  const offsets: number[] = [0];
  for (const obj of objects) {
    offsets.push(cursor);
    chunks.push(obj);
    cursor += obj.length;
  }
  const xrefPos = cursor;
  chunks.push(Buffer.from(`xref\n0 ${offsets.length}\n0000000000 65535 f \n`, "ascii"));
  for (const off of offsets.slice(1)) {
    chunks.push(Buffer.from(`${String(off).padStart(10, "0")} 00000 n \n`, "ascii"));
  }
  chunks.push(
    Buffer.from(`trailer\n<< /Size ${offsets.length} /Root 1 0 R >>\nstartxref\n${xrefPos}\n%%EOF\n`, "ascii"),
  );
  return Buffer.concat(chunks);
}

// --- ISO/IEC 18004 Byte-Mode QR Encoder (ECC Level M, Versions 1..9) ---

interface QrGroupSpec {
  blocks: number;
  dataCodewords: number;
}

interface QrVersionSpec {
  version: number;
  size: number;
  dataCodewords: number;
  eccPerBlock: number;
  groups: readonly QrGroupSpec[];
  alignCenters: number[];
}

const QR_VERSIONS_M: QrVersionSpec[] = [
  { version: 1, size: 21, dataCodewords: 16, eccPerBlock: 10, groups: [{ blocks: 1, dataCodewords: 16 }], alignCenters: [] },
  { version: 2, size: 25, dataCodewords: 28, eccPerBlock: 16, groups: [{ blocks: 1, dataCodewords: 28 }], alignCenters: [6, 18] },
  { version: 3, size: 29, dataCodewords: 44, eccPerBlock: 26, groups: [{ blocks: 1, dataCodewords: 44 }], alignCenters: [6, 22] },
  { version: 4, size: 33, dataCodewords: 64, eccPerBlock: 18, groups: [{ blocks: 2, dataCodewords: 32 }], alignCenters: [6, 26] },
  { version: 5, size: 37, dataCodewords: 86, eccPerBlock: 24, groups: [{ blocks: 2, dataCodewords: 43 }], alignCenters: [6, 30] },
  { version: 6, size: 41, dataCodewords: 108, eccPerBlock: 16, groups: [{ blocks: 4, dataCodewords: 27 }], alignCenters: [6, 34] },
  { version: 7, size: 45, dataCodewords: 124, eccPerBlock: 18, groups: [{ blocks: 4, dataCodewords: 31 }], alignCenters: [6, 22, 38] },
  {
    version: 8,
    size: 49,
    dataCodewords: 154,
    eccPerBlock: 22,
    groups: [
      { blocks: 2, dataCodewords: 38 },
      { blocks: 2, dataCodewords: 39 },
    ],
    alignCenters: [6, 24, 42],
  },
  {
    version: 9,
    size: 53,
    dataCodewords: 182,
    eccPerBlock: 22,
    groups: [
      { blocks: 3, dataCodewords: 36 },
      { blocks: 2, dataCodewords: 37 },
    ],
    alignCenters: [6, 26, 46],
  },
];

const GF_EXP = new Uint8Array(512);
const GF_LOG = new Uint8Array(256);
(() => {
  let x = 1;
  for (let i = 0; i < 255; i += 1) {
    GF_EXP[i] = x;
    GF_LOG[x] = i;
    x <<= 1;
    if (x & 0x100) x ^= 0x11d;
  }
  for (let i = 255; i < 512; i += 1) {
    GF_EXP[i] = GF_EXP[i - 255];
  }
})();

function gfMul(a: number, b: number): number {
  if (a === 0 || b === 0) return 0;
  return GF_EXP[GF_LOG[a] + GF_LOG[b]];
}

function reedSolomonEcc(data: Uint8Array, eccLen: number): Uint8Array {
  let gen = new Uint8Array([1]);
  for (let i = 0; i < eccLen; i += 1) {
    const next = new Uint8Array(gen.length + 1);
    const root = GF_EXP[i];
    for (let j = 0; j < gen.length; j += 1) {
      next[j] ^= gen[j];
      next[j + 1] ^= gfMul(gen[j], root);
    }
    gen = next;
  }

  const remainder = new Uint8Array(eccLen);
  for (const byte of data) {
    const factor = byte ^ remainder[0];
    remainder.copyWithin(0, 1);
    remainder[eccLen - 1] = 0;
    for (let j = 0; j < eccLen; j += 1) {
      remainder[j] ^= gfMul(gen[j + 1], factor);
    }
  }
  return remainder;
}

function encodeQrPayload(bytes: Uint8Array, spec: QrVersionSpec): Uint8Array {
  const bits: number[] = [];
  const pushBits = (val: number, len: number): void => {
    for (let i = len - 1; i >= 0; i -= 1) {
      bits.push((val >>> i) & 1);
    }
  };

  // Mode indicator 0100 (Byte), 8-bit character count (Versions 1..9)
  pushBits(0b0100, 4);
  pushBits(bytes.length, 8);
  for (const b of bytes) {
    pushBits(b, 8);
  }

  const maxBits = spec.dataCodewords * 8;
  const termLen = Math.min(4, maxBits - bits.length);
  pushBits(0, termLen);
  while (bits.length % 8 !== 0) {
    bits.push(0);
  }

  const data = new Uint8Array(spec.dataCodewords);
  for (let i = 0; i < bits.length / 8; i += 1) {
    let val = 0;
    for (let b = 0; b < 8; b += 1) {
      val = (val << 1) | bits[i * 8 + b];
    }
    data[i] = val;
  }
  const padBytes = [0xec, 0x11];
  for (let i = bits.length / 8, p = 0; i < spec.dataCodewords; i += 1, p += 1) {
    data[i] = padBytes[p % 2];
  }

  // Partition into ISO 18004 Reed-Solomon groups/blocks and interleave data before ECC.
  const dataBlocks: Uint8Array[] = [];
  const eccBlocks: Uint8Array[] = [];
  let cursor = 0;
  for (const group of spec.groups) {
    for (let b = 0; b < group.blocks; b += 1) {
      const slice = data.subarray(cursor, cursor + group.dataCodewords);
      cursor += group.dataCodewords;
      dataBlocks.push(slice);
      eccBlocks.push(reedSolomonEcc(slice, spec.eccPerBlock));
    }
  }

  const maxBlockDataLen = Math.max(...dataBlocks.map((b) => b.length));
  const interleaved = new Uint8Array(spec.dataCodewords + dataBlocks.length * spec.eccPerBlock);
  let outIdx = 0;
  for (let i = 0; i < maxBlockDataLen; i += 1) {
    for (const block of dataBlocks) {
      if (i < block.length) {
        interleaved[outIdx++] = block[i];
      }
    }
  }
  for (let i = 0; i < spec.eccPerBlock; i += 1) {
    for (const ecc of eccBlocks) {
      interleaved[outIdx++] = ecc[i];
    }
  }
  return interleaved;
}

function formatBitsForMask(mask: number): number {
  // ECC Level M = 00
  const data = (0b00 << 3) | mask;
  let rem = data << 10;
  for (let i = 14; i >= 10; i -= 1) {
    if ((rem >>> i) & 1) {
      rem ^= 0x537 << (i - 10);
    }
  }
  return ((data << 10) | rem) ^ 0x5412;
}

function setQrModule(
  isFunc: boolean[][],
  base: boolean[][],
  size: number,
  r: number,
  c: number,
  dark: boolean,
): void {
  if (r >= 0 && r < size && c >= 0 && c < size) {
    isFunc[r][c] = true;
    base[r][c] = dark;
  }
}

function placeFinderPattern(isFunc: boolean[][], base: boolean[][], size: number, row0: number, col0: number): void {
  for (let r = -1; r <= 7; r += 1) {
    for (let c = -1; c <= 7; c += 1) {
      const inBox = r >= 0 && r <= 6 && c >= 0 && c <= 6;
      const onBorder = r === 0 || r === 6 || c === 0 || c === 6;
      const onCore = r >= 2 && r <= 4 && c >= 2 && c <= 4;
      setQrModule(isFunc, base, size, row0 + r, col0 + c, inBox && (onBorder || onCore));
    }
  }
}

function placeAlignmentPattern(isFunc: boolean[][], base: boolean[][], size: number, cy: number, cx: number): void {
  for (let dr = -2; dr <= 2; dr += 1) {
    for (let dc = -2; dc <= 2; dc += 1) {
      const dark = Math.max(Math.abs(dr), Math.abs(dc)) !== 1;
      setQrModule(isFunc, base, size, cy + dr, cx + dc, dark);
    }
  }
}

function placeVersionInfo(isFunc: boolean[][], base: boolean[][], version: number, size: number): void {
  if (version < 7) return;
  let rem = version << 12;
  for (let i = 17; i >= 12; i -= 1) {
    if ((rem >>> i) & 1) {
      rem ^= 0x1f25 << (i - 12);
    }
  }
  const versionBits = (version << 12) | rem;
  for (let idx = 0; idx < 18; idx += 1) {
    const dark = Boolean((versionBits >>> idx) & 1);
    const a = Math.floor(idx / 3);
    const b = size - 11 + (idx % 3);
    setQrModule(isFunc, base, size, a, b, dark);
    setQrModule(isFunc, base, size, b, a, dark);
  }
}

function placeFunctionModules(isFunc: boolean[][], base: boolean[][], spec: QrVersionSpec): void {
  const { size } = spec;
  placeFinderPattern(isFunc, base, size, 0, 0);
  placeFinderPattern(isFunc, base, size, 0, size - 7);
  placeFinderPattern(isFunc, base, size, size - 7, 0);

  for (let i = 8; i < size - 8; i += 1) {
    setQrModule(isFunc, base, size, 6, i, i % 2 === 0);
    setQrModule(isFunc, base, size, i, 6, i % 2 === 0);
  }

  for (const cy of spec.alignCenters) {
    for (const cx of spec.alignCenters) {
      const overlapsFinder = (cy === 6 && cx === 6) || (cy === 6 && cx > size - 10) || (cy > size - 10 && cx === 6);
      if (!overlapsFinder) {
        placeAlignmentPattern(isFunc, base, size, cy, cx);
      }
    }
  }

  for (let i = 0; i < 9; i += 1) {
    if (i !== 6) {
      isFunc[8][i] = true;
      isFunc[i][8] = true;
    }
  }
  for (let i = 0; i < 8; i += 1) {
    isFunc[8][size - 1 - i] = true;
    isFunc[size - 1 - i][8] = true;
  }
  setQrModule(isFunc, base, size, size - 8, 8, true);
  // Versions >= 7 reserve two 6x3 BCH(18,6) version information regions near opposite finders.
  placeVersionInfo(isFunc, base, spec.version, size);
}

function placeDataBits(isFunc: boolean[][], base: boolean[][], size: number, codewords: Uint8Array): void {
  let bitIdx = 0;
  const totalBits = codewords.length * 8;
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    for (let vert = 0; vert < size; vert += 1) {
      const upward = ((right + 1) & 2) === 0;
      const r = upward ? size - 1 - vert : vert;
      for (let j = 0; j < 2; j += 1) {
        const c = right - j;
        if (!isFunc[r][c] && bitIdx < totalBits) {
          base[r][c] = Boolean((codewords[bitIdx >>> 3] >>> (7 - (bitIdx & 7))) & 1);
          bitIdx += 1;
        }
      }
    }
  }
}

function qrMaskBit(mask: number, r: number, c: number): boolean {
  switch (mask) {
    case 0:
      return (r + c) % 2 === 0;
    case 1:
      return r % 2 === 0;
    case 2:
      return c % 3 === 0;
    case 3:
      return (r + c) % 3 === 0;
    case 4:
      return (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0;
    case 5:
      return ((r * c) % 2) + ((r * c) % 3) === 0;
    case 6:
      return (((r * c) % 2) + ((r * c) % 3)) % 2 === 0;
    default:
      return (((r + c) % 2) + ((r * c) % 3)) % 2 === 0;
  }
}

function applyMaskAndFormat(base: boolean[][], isFunc: boolean[][], size: number, mask: number): boolean[][] {
  const grid = base.map((row, r) => row.map((val, c) => (isFunc[r][c] ? val : val !== qrMaskBit(mask, r, c))));
  const fmt = formatBitsForMask(mask);
  for (let i = 0; i < 6; i += 1) {
    const bit = Boolean((fmt >>> i) & 1);
    grid[8][i] = bit;
    grid[size - 1 - i][8] = bit;
  }
  const bit6 = Boolean((fmt >>> 6) & 1);
  const bit7 = Boolean((fmt >>> 7) & 1);
  const bit8 = Boolean((fmt >>> 8) & 1);
  grid[8][7] = bit6;
  grid[size - 7][8] = bit6;
  grid[8][8] = bit7;
  grid[8][size - 8] = bit7;
  grid[7][8] = bit8;
  grid[8][size - 7] = bit8;
  for (let i = 9; i < 15; i += 1) {
    const bit = Boolean((fmt >>> i) & 1);
    grid[14 - i][8] = bit;
    grid[8][size - 15 + i] = bit;
  }
  return grid;
}

function scoreLineRuns(grid: boolean[][], size: number, horizontal: boolean): number {
  let score = 0;
  for (let outer = 0; outer < size; outer += 1) {
    let runLen = 1;
    let prev = horizontal ? grid[outer][0] : grid[0][outer];
    for (let inner = 1; inner < size; inner += 1) {
      const curr = horizontal ? grid[outer][inner] : grid[inner][outer];
      if (curr === prev) {
        runLen += 1;
      } else {
        if (runLen >= 5) score += 3 + (runLen - 5);
        runLen = 1;
        prev = curr;
      }
    }
    if (runLen >= 5) score += 3 + (runLen - 5);
  }
  return score;
}

function scoreBlocksAndBalance(grid: boolean[][], size: number): number {
  let score = 0;
  let darkCount = 0;
  for (let r = 0; r < size; r += 1) {
    for (let c = 0; c < size; c += 1) {
      const val = grid[r][c];
      if (val) darkCount += 1;
      const hasRight = c + 1 < size;
      const hasDown = r + 1 < size;
      if (hasRight && hasDown && val === grid[r][c + 1] && val === grid[r + 1][c] && val === grid[r + 1][c + 1]) {
        score += 3;
      }
    }
  }
  const percent = (darkCount * 100) / (size * size);
  return score + Math.floor(Math.abs(percent - 50) / 5) * 10;
}

function computePenaltyScore(grid: boolean[][]): number {
  const size = grid.length;
  return scoreLineRuns(grid, size, true) + scoreLineRuns(grid, size, false) + scoreBlocksAndBalance(grid, size);
}

function buildQrMatrix(verifyUrl: string): boolean[][] {
  const rawBytes = Buffer.from(verifyUrl, "utf8");
  const spec = QR_VERSIONS_M.find((v) => v.dataCodewords - 2 >= rawBytes.length);
  if (!spec) {
    throw new DomainError(422, "URL too long for QR", "Verification URL exceeds maximum QR byte capacity (180 bytes).");
  }
  const codewords = encodeQrPayload(rawBytes, spec);

  const size = spec.size;
  const isFunc: boolean[][] = Array.from({ length: size }, () => Array<boolean>(size).fill(false));
  const base: boolean[][] = Array.from({ length: size }, () => Array<boolean>(size).fill(false));

  placeFunctionModules(isFunc, base, spec);
  placeDataBits(isFunc, base, size, codewords);

  let bestGrid = applyMaskAndFormat(base, isFunc, size, 0);
  let bestScore = computePenaltyScore(bestGrid);
  for (let mask = 1; mask < 8; mask += 1) {
    const candidate = applyMaskAndFormat(base, isFunc, size, mask);
    const sc = computePenaltyScore(candidate);
    if (sc < bestScore) {
      bestScore = sc;
      bestGrid = candidate;
    }
  }
  return bestGrid;
}

/**
 * Generates an ISO/IEC 18004 (Byte mode, ECC Level M, Versions 1–9) scannable QR code SVG
 * encoding the offer's public verification URL without truncation.
 */
export function renderVerificationQrSvg(verifyUrl: string, publicId: string): string {
  const modules = buildQrMatrix(verifyUrl);
  const size = modules.length;
  const cell = 8;
  const quiet = 4;
  const dim = (size + quiet * 2) * cell;
  const rects: string[] = [];
  for (let r = 0; r < size; r += 1) {
    for (let c = 0; c < size; c += 1) {
      if (modules[r][c]) {
        const x = (c + quiet) * cell;
        const y = (r + quiet) * cell;
        rects.push(`<rect x="${x}" y="${y}" width="${cell}" height="${cell}"/>`);
      }
    }
  }

  return (
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${dim} ${dim}" ` +
    `width="${dim}" height="${dim}" role="img" aria-label="Verification QR code for ${escapeXml(publicId)}">` +
    `<rect width="${dim}" height="${dim}" fill="#ffffff"/>` +
    `<g fill="#0f172a">${rects.join("")}</g>` +
    `</svg>`
  );
}
