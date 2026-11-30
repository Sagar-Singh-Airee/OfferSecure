import type { AppSettings } from "./config.js";

type OcrStatus = "NOT_NEEDED" | "COMPLETED" | "UNAVAILABLE" | "FAILED";

export interface OcrResult {
  text: string;
  status: OcrStatus;
  provider: string;
}

function parseSafeOcrEndpoint(rawUrl: string, env?: string): string | null {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
      return null;
    }
    if (parsed.username || parsed.password) {
      return null;
    }
    const isLoopback = ["localhost", "127.0.0.1", "::1", "[::1]"].includes(parsed.hostname.toLowerCase());
    if (env === "production" && parsed.protocol === "http:" && !isLoopback) {
      return null;
    }
    return parsed.toString();
  } catch {
    return null;
  }
}

/**
 * Invokes an external cloud OCR endpoint only when native PDF/image extraction yields fewer than
 * 20 readable characters, keeping image/scan fallback deterministic and time-bounded (8s).
 */
export async function runOptionalOcr(
  content: Buffer,
  mediaType: string,
  readableLength: number,
  settings: Pick<AppSettings, "googleCloudOcrEndpoint"> & Partial<Pick<AppSettings, "env">>,
  fetchImpl: typeof fetch = fetch,
): Promise<OcrResult> {
  if (mediaType === "text/plain" || readableLength >= 20) {
    return {
      text: "",
      status: "NOT_NEEDED",
      provider: "native-extractor",
    };
  }

  if (!settings.googleCloudOcrEndpoint) {
    return {
      text: "",
      status: "UNAVAILABLE",
      provider: "none-configured",
    };
  }

  const endpointUrl = parseSafeOcrEndpoint(settings.googleCloudOcrEndpoint, settings.env);
  if (!endpointUrl) {
    return {
      text: "",
      status: "FAILED",
      provider: "cloud-ocr",
    };
  }

  try {
    const response = await fetchImpl(endpointUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({
        mime_type: mediaType,
        content_base64: content.toString("base64"),
      }),
      signal: AbortSignal.timeout(8000),
    });
    if (!response.ok) {
      return { text: "", status: "FAILED", provider: "cloud-ocr" };
    }
    const payload = (await response.json()) as { text?: unknown };
    const text = typeof payload.text === "string" ? payload.text.trim() : "";
    if (!text) {
      return { text: "", status: "FAILED", provider: "cloud-ocr" };
    }
    return { text, status: "COMPLETED", provider: "cloud-ocr" };
  } catch (err) {
    console.warn("Optional cloud OCR invocation failed; continuing without OCR:", err);
    return { text: "", status: "FAILED", provider: "cloud-ocr" };
  }
}
