import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { buildKeyRing, getSettings } from "../config.js";
import { runOptionalOcr } from "../ocr.js";
import { AppStore } from "../store.js";

describe("OCR adapter and runtime configuration", () => {
  const originalEnv = { ...process.env };

  afterEach(() => {
    process.env = { ...originalEnv };
  });

  it("handles native-sufficient, unconfigured, successful, and failing cloud OCR calls", async () => {
    const skipped = await runOptionalOcr(Buffer.from("hello world"), "text/plain", 11, {
      googleCloudOcrEndpoint: "https://ocr.invalid",
    });
    expect(skipped.status).toBe("NOT_NEEDED");

    const unavailable = await runOptionalOcr(Buffer.from([0x89, 0x50]), "image/png", 0, {
      googleCloudOcrEndpoint: "",
    });
    expect(unavailable.status).toBe("UNAVAILABLE");

    const ok = await runOptionalOcr(
      Buffer.from([0x89, 0x50]),
      "image/png",
      0,
      { googleCloudOcrEndpoint: "https://ocr.example/extract" },
      async () => new Response(JSON.stringify({ text: "Offer from Acme Corp" }), { status: 200 }),
    );
    expect(ok).toEqual({ text: "Offer from Acme Corp", status: "COMPLETED", provider: "cloud-ocr" });

    const failed = await runOptionalOcr(
      Buffer.from([0x89, 0x50]),
      "image/png",
      0,
      { googleCloudOcrEndpoint: "https://ocr.example/extract" },
      async () => new Response("error", { status: 502 }),
    );
    expect(failed.status).toBe("FAILED");
  });

  it("enforces production secrets (via ENV or NODE_ENV), skips demo seeding in production, and supports MASTER_KEYS rotation", async () => {
    process.env.ENV = "production";
    process.env.JWT_SECRET = "demo-only-secret-change-me-before-production";
    expect(() => getSettings()).toThrow(/JWT_SECRET/);

    delete process.env.ENV;
    process.env.NODE_ENV = "production";
    process.env.JWT_SECRET = "demo-only-secret-change-me-before-production";
    expect(() => getSettings()).toThrow(/JWT_SECRET/);

    process.env.JWT_SECRET = "a-very-strong-unique-production-jwt-secret-12345";
    process.env.MASTER_KEY = "ZGVtby1vbmx5LTMyLWJ5dGUtbWFzdGVyLWtleS0xMjM=";
    process.env.MASTER_KEYS = "";
    expect(() => getSettings()).toThrow(/MASTER_KEY/);

    process.env.MASTER_KEY = "YWFhYWFhYWFhYWFhYWFhYWFhYWFhYWFhYWFhYWFhYWE=";
    const prodSettings = getSettings();
    expect(prodSettings.env).toBe("production");
    const prodStore = new AppStore(":memory:");
    await prodStore.seedDemoData(prodSettings);
    expect(prodStore.users.size).toBe(0);
    expect(prodStore.companies.size).toBe(0);

    const keyBytes = Buffer.alloc(32, 7);
    const v2Key = Buffer.alloc(32, 9).toString("base64url");
    const ring = buildKeyRing(keyBytes, `v2:${v2Key}`, "v2");
    expect(ring.activeKeyId).toBe("v2");
    expect(ring.keyRing.has("v1")).toBe(true);
    expect(ring.keyRing.has("v2")).toBe(true);

    delete process.env.OFFERSECURE_DATA_FILE;
    process.env.ENV = "demo";
    expect(getSettings().dataFilePath).toBe(path.resolve(process.cwd(), ".data", "offersecure-store.json"));

    const customDataFile = path.join(os.tmpdir(), "offersecure-custom.json");
    process.env.OFFERSECURE_DATA_FILE = customDataFile;
    expect(getSettings().dataFilePath).toBe(customDataFile);
  });
});
