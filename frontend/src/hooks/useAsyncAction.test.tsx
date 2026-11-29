// @vitest-environment happy-dom
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { toErrorMessage } from "../utils/format";
import { useAsyncAction } from "./useAsyncAction";

describe("toErrorMessage", () => {
  it("returns Error.message when non-empty and falls back otherwise", () => {
    expect(toErrorMessage(new Error("Request timed out"), "Fallback")).toBe("Request timed out");
    expect(toErrorMessage(new Error(""), "Fallback")).toBe("Fallback");
    expect(toErrorMessage("string failure", "Fallback")).toBe("Fallback");
    expect(toErrorMessage(null, "Fallback")).toBe("Fallback");
  });
});

describe("useAsyncAction", () => {
  afterEach(() => {
    cleanup();
  });

  it("tracks keyed busy state, returns resolved value, and manages notices", async () => {
    const { result } = renderHook(() => useAsyncAction());

    expect(result.current.busyKey).toBeNull();
    expect(result.current.notice).toBe("");
    expect(result.current.failure).toBe("");

    let resolveTask: (value: string) => void = () => undefined;
    const pending = new Promise<string>((resolve) => {
      resolveTask = resolve;
    });

    let promise: Promise<string | undefined> = Promise.resolve(undefined);
    act(() => {
      promise = result.current.run("save", () => pending, { fallback: "Save failed" });
    });

    expect(result.current.busyKey).toBe("save");

    await act(async () => {
      resolveTask("saved-id");
      const output = await promise;
      expect(output).toBe("saved-id");
    });

    expect(result.current.busyKey).toBeNull();
    expect(result.current.failure).toBe("");

    act(() => {
      result.current.setNotice("Saved record.");
    });
    expect(result.current.notice).toBe("Saved record.");

    // Default keepNotice=false clears previous notice at action start
    await act(async () => {
      await result.current.run("refresh", async () => "ok", { fallback: "Refresh failed" });
    });
    expect(result.current.notice).toBe("");

    // keepNotice=true preserves existing notice
    act(() => {
      result.current.setNotice("Preserved banner");
    });
    await act(async () => {
      await result.current.run("inspect", async () => "ok", {
        fallback: "Inspect failed",
        keepNotice: true,
      });
    });
    expect(result.current.notice).toBe("Preserved banner");
  });

  it("captures thrown errors with fallback and clears messages via clearMessages", async () => {
    const { result } = renderHook(() => useAsyncAction());

    await act(async () => {
      const value = await result.current.run(
        "submit",
        async () => {
          throw new Error("Server rejected signature");
        },
        { fallback: "Submission failed" },
      );
      expect(value).toBeUndefined();
    });

    expect(result.current.busyKey).toBeNull();
    expect(result.current.failure).toBe("Server rejected signature");

    await act(async () => {
      await result.current.run(
        "unknown",
        async () => {
          throw { code: 500 };
        },
        { fallback: "Unexpected server error" },
      );
    });
    expect(result.current.failure).toBe("Unexpected server error");

    act(() => {
      result.current.setNotice("Temporary note");
      result.current.clearMessages();
    });
    expect(result.current.notice).toBe("");
    expect(result.current.failure).toBe("");
  });
});
