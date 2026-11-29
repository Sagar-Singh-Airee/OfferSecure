import type { AppSettings } from "./config.js";

export type OcrStatus = "NOT_NEEDED" | "COMPLETED" | "UNAVAILABLE" | "FAILED";

export interface OcrResult {
  text: string;
  status: OcrStatus;
  provider: string;
}

/**
 * Invokes an external cloud OCR endpoint only when native PDF/image extraction yields fewer than
 * 20 readable characters, keeping image/scan fallback deterministic and time-bounded (8s).
 */
export async function runOptionalOcr(
  content: Buffer,
  mediaType: string,
  readableLength: number,
  settings: Pick<AppSettings, "googleCloudOcrEndpoint">,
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

  try {
    const response = await fetchImpl(settings.googleCloudOcrEndpoint, {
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
