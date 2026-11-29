import { afterEach, describe, expect, it, vi } from "vitest";
import { api } from "./api";

describe("api helper", () => {
  afterEach(() => {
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
});
