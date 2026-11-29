import { afterEach, describe, expect, it, vi } from "vitest";

describe("optional Firebase authentication", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.resetModules();
  });

  it("does not make an identity-provider request until explicitly configured", async () => {
    vi.stubEnv("VITE_FIREBASE_ENABLED", "false");
    vi.stubEnv("VITE_FIREBASE_API_KEY", "");
    vi.stubEnv("VITE_FIREBASE_PROJECT_ID", "");
    const firebase = await import("./firebase");
    expect(firebase.firebaseEnabled).toBe(false);
    await expect(firebase.firebasePasswordIdToken("person@example.test", "a-safe-password", false)).rejects.toThrow(
      "not configured",
    );
  });
});
