import { afterEach, describe, expect, it, vi } from "vitest";
import {
  api,
  downloadProtectedFile,
  getSessionHint,
  offersApi,
  registerSessionLifecycle,
  setSessionHint,
  sharesApi,
} from "./api";

type FetchTarget = string | URL | Request;

describe("api helper", () => {
  afterEach(() => {
    registerSessionLifecycle(null);
    vi.unstubAllGlobals();
  });

  it("attaches bearer token and returns parsed JSON on 200", async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ id: "u1", role: "CANDIDATE" }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }),
    );
    vi.stubGlobal("fetch", fetchMock);

    const result = await api<{ id: string; role: string }>("/me", "tok-123");
    expect(result).toEqual({ id: "u1", role: "CANDIDATE" });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect((init.headers as Record<string, string>).Authorization).toBe("Bearer tok-123");
  });

  it("returns undefined on 204 No Content", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(null, { status: 204 })));
    const result = await api<void>("/auth/logout", "tok-123", { method: "POST" });
    expect(result).toBeUndefined();
  });

  it("throws ApiError with status and server detail on failure", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        new Response(JSON.stringify({ detail: "Invalid credentials." }), {
          status: 401,
          headers: { "Content-Type": "application/json" },
        }),
      ),
    );

    await expect(api("/auth/login", undefined, { method: "POST" })).rejects.toMatchObject({
      message: "Invalid credentials.",
      status: 401,
    });
  });

  it("normalizes network failures and malformed JSON responses cleanly", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("Failed to fetch")));
    await expect(api("/offers", "tok")).rejects.toMatchObject({
      message: "Network request failed. Check your connection and try again.",
    });

    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        new Response("<html>unexpected proxy html</html>", {
          status: 200,
          headers: { "Content-Type": "text/html" },
        }),
      ),
    );
    await expect(api("/offers", "tok")).rejects.toMatchObject({
      message: "Received an unexpected response format from the server.",
      status: 200,
    });
  });

  it("dispatches domain endpoint clients accurately", async () => {
    const fetchMock = vi.fn<typeof fetch>(
      async () =>
        new Response(JSON.stringify({ items: [], total: 0 }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        }),
    );
    vi.stubGlobal("fetch", fetchMock);

    await offersApi.list("tok", 50);
    expect(String(fetchMock.mock.calls[0]?.[0])).toContain("/offers?limit=50");

    await sharesApi.revoke("tok", "sh-1");
    expect(String(fetchMock.mock.calls[1]?.[0])).toContain("/shares/sh-1");
    expect(fetchMock.mock.calls[1]?.[1]?.method).toBe("DELETE");
  });

  it("performs a single-flight /auth/refresh on concurrent 401 responses and retries with the new token", async () => {
    const onRefreshed = vi.fn();
    const onExpired = vi.fn();
    registerSessionLifecycle({ onRefreshed, onExpired });

    let refreshCalls = 0;
    const fetchMock = vi.fn(async (input: FetchTarget, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith("/auth/refresh")) {
        refreshCalls += 1;
        return new Response(JSON.stringify({ access_token: "fresh-tok" }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      const auth = (init?.headers as Record<string, string> | undefined)?.Authorization;
      if (auth === "Bearer stale-tok") {
        return new Response(JSON.stringify({ detail: "Expired" }), { status: 401 });
      }
      return new Response(JSON.stringify({ ok: true, path: url }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    });
    vi.stubGlobal("fetch", fetchMock);

    const [a, b] = await Promise.all([
      api<{ ok: boolean; path: string }>("/offers", "stale-tok"),
      api<{ ok: boolean; path: string }>("/shares", "stale-tok"),
    ]);

    expect(a.ok).toBe(true);
    expect(b.ok).toBe(true);
    expect(refreshCalls).toBe(1);
    expect(onRefreshed).toHaveBeenCalledWith("fresh-tok");
    expect(onExpired).not.toHaveBeenCalled();
  });

  it("invokes onExpired when silent refresh returns 401", async () => {
    const onRefreshed = vi.fn();
    const onExpired = vi.fn();
    registerSessionLifecycle({ onRefreshed, onExpired });

    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(new Response(JSON.stringify({ detail: "Expired" }), { status: 401 })),
    );

    await expect(api("/me", "stale-tok")).rejects.toMatchObject({ status: 401 });
    expect(onRefreshed).not.toHaveBeenCalled();
    expect(onExpired).toHaveBeenCalledTimes(1);
  });

  it("downloads protected binary artifacts with sanitized filenames after 401 silent refresh and manages session hints", async () => {
    const onRefreshed = vi.fn();
    registerSessionLifecycle({ onRefreshed, onExpired: vi.fn() });

    const createdLinks: Array<{ href: string; download: string; rel: string; click: () => void; remove: () => void }> = [];
    vi.stubGlobal("document", {
      createElement: () => {
        const el = { href: "", download: "", rel: "", click: vi.fn(), remove: vi.fn() };
        createdLinks.push(el);
        return el;
      },
      body: { appendChild: vi.fn() },
    });
    vi.stubGlobal("window", {
      setTimeout: vi.fn(),
      localStorage: (() => {
        const mem = new Map<string, string>();
        return {
          getItem: (k: string) => mem.get(k) ?? null,
          setItem: (k: string, v: string) => mem.set(k, v),
          removeItem: (k: string) => mem.delete(k),
        };
      })(),
    });
    vi.stubGlobal("URL", {
      createObjectURL: vi.fn(() => "blob:mock-artifact"),
      revokeObjectURL: vi.fn(),
    });

    const fetchMock = vi.fn(async (input: FetchTarget, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith("/auth/refresh")) {
        return new Response(JSON.stringify({ access_token: "fresh-dl-tok" }), { status: 200 });
      }
      const auth = (init?.headers as Record<string, string> | undefined)?.Authorization;
      if (auth === "Bearer stale-tok") {
        return new Response(JSON.stringify({ detail: "Expired" }), { status: 401 });
      }
      return new Response(new Blob(["%PDF-1.4"], { type: "application/pdf" }), { status: 200 });
    });
    vi.stubGlobal("fetch", fetchMock);

    await downloadProtectedFile("/issuer/offers/o1/pdf", "stale-tok", "../evil/offer?.pdf");
    expect(onRefreshed).toHaveBeenCalledWith("fresh-dl-tok");
    expect(createdLinks[0]?.download).toBe(".._evil_offer_.pdf");
    expect(createdLinks[0]?.rel).toBe("noopener");
    expect(createdLinks[0]?.click).toHaveBeenCalledTimes(1);

    setSessionHint(true);
    expect(getSessionHint()).toBe(true);
    setSessionHint(false);
    expect(getSessionHint()).toBe(false);
  });

  it("covers AbortError propagation, problem titles, refresh fallbacks, download errors, and storage catches", async () => {
    // AbortError propagates directly without wrapping from both fetch and response.json()
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new DOMException("Aborted", "AbortError")));
    await expect(api("/offers", "tok")).rejects.toMatchObject({ name: "AbortError" });

    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        json: vi.fn().mockRejectedValue(new DOMException("Aborted during JSON", "AbortError")),
      }),
    );
    await expect(api("/offers", "tok")).rejects.toMatchObject({ name: "AbortError" });

    // Problem title preserved and non-JSON error responses fall back cleanly
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        new Response(JSON.stringify({ title: "Forbidden", detail: "Admin required." }), {
          status: 403,
          headers: { "Content-Type": "application/problem+json" },
        }),
      ),
    );
    await expect(api("/admin/users", "tok")).rejects.toMatchObject({
      status: 403,
      title: "Forbidden",
      message: "Admin required.",
    });

    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("Gateway error", { status: 502 })));
    await expect(api("/offers", "tok")).rejects.toMatchObject({
      status: 502,
      message: "Something went wrong. Please try again.",
    });

    // Silent refresh returning 200 without access_token or throwing invokes onExpired / returns null cleanly
    const onExpired = vi.fn();
    registerSessionLifecycle({ onRefreshed: vi.fn(), onExpired });
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: FetchTarget) => {
        if (String(input).endsWith("/auth/refresh")) {
          return new Response(JSON.stringify({}), { status: 200 });
        }
        return new Response(JSON.stringify({ detail: "Expired" }), { status: 401 });
      }),
    );
    await expect(api("/me", "stale-tok")).rejects.toMatchObject({ status: 401 });
    expect(onExpired).toHaveBeenCalledTimes(1);

    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: FetchTarget) => {
        if (String(input).endsWith("/auth/refresh")) {
          throw new TypeError("Offline");
        }
        return new Response(JSON.stringify({ detail: "Expired" }), { status: 401 });
      }),
    );
    await expect(api("/me", "stale-tok")).rejects.toMatchObject({ status: 401 });

    // downloadProtectedFile handles failed refresh, error fallback text, empty filename fallback, and timer cleanup
    await expect(downloadProtectedFile("/issuer/offers/o1/pdf", "stale-tok", "offer.pdf")).rejects.toMatchObject({
      status: 401,
    });

    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("Unavailable", { status: 503 })));
    await expect(downloadProtectedFile("/issuer/offers/o1/pdf", "tok", "offer.pdf")).rejects.toMatchObject({
      status: 503,
      message: "Could not download the requested artifact.",
    });

    const revokeSpy = vi.fn();
    vi.stubGlobal("document", {
      createElement: () => ({ href: "", download: "", rel: "", click: vi.fn(), remove: vi.fn() }),
      body: { appendChild: vi.fn() },
    });
    vi.stubGlobal("window", {
      setTimeout: (cb: () => void) => {
        cb();
        return 1;
      },
      get localStorage() {
        throw new DOMException("Storage blocked", "SecurityError");
      },
    });
    vi.stubGlobal("URL", {
      createObjectURL: vi.fn(() => "blob:fallback-artifact"),
      revokeObjectURL: revokeSpy,
    });
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(new Response(new Blob(["svg"]), { status: 200 })),
    );

    await downloadProtectedFile("/issuer/offers/o1/qr", "tok", "");
    expect(revokeSpy).toHaveBeenCalledWith("blob:fallback-artifact");

    // Storage exceptions are swallowed gracefully
    expect(getSessionHint()).toBe(false);
    expect(() => setSessionHint(true)).not.toThrow();
    expect(() => setSessionHint(false)).not.toThrow();
  });
});
