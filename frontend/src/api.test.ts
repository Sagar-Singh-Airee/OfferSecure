import { afterEach, describe, expect, it, vi } from "vitest";
import { api, registerSessionLifecycle } from "./api";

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

  it("performs a single-flight /auth/refresh on concurrent 401 responses and retries with the new token", async () => {
    const onRefreshed = vi.fn();
    const onExpired = vi.fn();
    registerSessionLifecycle({ onRefreshed, onExpired });

    let refreshCalls = 0;
    const fetchMock = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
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
});
