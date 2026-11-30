// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vitest";

describe("optional Firebase authentication", () => {
  afterEach(() => {
    delete window.google;
    document.head.innerHTML = "";
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    vi.resetModules();
  });

  it("does not make an identity-provider request until explicitly configured", async () => {
    vi.stubEnv("VITE_FIREBASE_ENABLED", "false");
    vi.stubEnv("VITE_FIREBASE_API_KEY", "");
    vi.stubEnv("VITE_FIREBASE_PROJECT_ID", "");
    const firebase = await import("./firebase");
    expect(firebase.firebaseEnabled).toBe(false);
    expect(firebase.googleSignInEnabled).toBe(false);
    await expect(firebase.firebasePasswordIdToken("person@example.test", "a-safe-password", false)).rejects.toThrow(
      "not configured",
    );
    await expect(firebase.firebaseGoogleIdToken()).rejects.toThrow("Google sign-in requires");
  });

  it("exchanges password credentials via Identity Toolkit and sanitizes provider errors", async () => {
    vi.stubEnv("VITE_FIREBASE_ENABLED", "true");
    vi.stubEnv("VITE_FIREBASE_API_KEY", "web-key-123");
    vi.stubEnv("VITE_FIREBASE_PROJECT_ID", "offersecure-demo");

    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ idToken: "fb-pass-token" }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        }),
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ error: { message: "INVALID_PASSWORD" } }), {
          status: 400,
          headers: { "Content-Type": "application/json" },
        }),
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ error: { message: "UNLISTED_INTERNAL_ERROR" } }), {
          status: 400,
          headers: { "Content-Type": "application/json" },
        }),
      );
    vi.stubGlobal("fetch", fetchMock);

    const firebase = await import("./firebase");
    expect(firebase.firebaseEnabled).toBe(true);

    const token = await firebase.firebasePasswordIdToken("alice@example.test", "StrongPassphrase!", true);
    expect(token).toBe("fb-pass-token");
    expect(String(fetchMock.mock.calls[0]?.[0])).toContain("accounts:signUp?key=web-key-123");

    await expect(
      firebase.firebasePasswordIdToken("alice@example.test", "wrong-password", false),
    ).rejects.toThrow("Invalid email or password.");
    expect(String(fetchMock.mock.calls[1]?.[0])).toContain("accounts:signInWithPassword");

    await expect(
      firebase.firebasePasswordIdToken("alice@example.test", "wrong-password", false),
    ).rejects.toThrow("Firebase sign-in could not be completed.");
  });

  it("completes Google Sign-In via GSI callback and handles dismissed prompts", async () => {
    vi.stubEnv("VITE_FIREBASE_ENABLED", "true");
    vi.stubEnv("VITE_FIREBASE_API_KEY", "web-key-123");
    vi.stubEnv("VITE_FIREBASE_PROJECT_ID", "offersecure-demo");
    vi.stubEnv("VITE_GOOGLE_CLIENT_ID", "google-client-id-123");

    let capturedCallback: ((resp: { credential?: string }) => void) | undefined;
    let promptMode: "credential" | "skipped" = "credential";

    window.google = {
      accounts: {
        id: {
          initialize: (cfg) => {
            capturedCallback = cfg.callback;
          },
          prompt: (momentListener) => {
            if (promptMode === "skipped") {
              momentListener?.({
                isNotDisplayed: () => false,
                isSkippedMoment: () => true,
              });
            } else {
              capturedCallback?.({ credential: "google-id-jwt" });
            }
          },
        },
      },
    };

    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(JSON.stringify({ idToken: "fb-google-token" }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }),
    );
    vi.stubGlobal("fetch", fetchMock);

    const firebase = await import("./firebase");
    expect(firebase.googleSignInEnabled).toBe(true);

    const idToken = await firebase.firebaseGoogleIdToken();
    expect(idToken).toBe("fb-google-token");
    expect(String(fetchMock.mock.calls[0]?.[0])).toContain("accounts:signInWithIdp");

    promptMode = "skipped";
    await expect(firebase.firebaseGoogleIdToken()).rejects.toThrow(/dismissed or blocked/i);
  });
});
