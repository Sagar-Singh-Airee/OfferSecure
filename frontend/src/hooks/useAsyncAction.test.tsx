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

    let resolveTask: ((value: string) => void) | undefined;
    const pending = new Promise<string>((resolve) => {
      resolveTask = resolve;
    });

    let promise: Promise<string | undefined> = Promise.resolve(undefined);
    act(() => {
      promise = result.current.run("save", () => pending, { fallback: "Save failed" });
    });

    expect(result.current.busyKey).toBe("save");

    await act(async () => {
      resolveTask?.("saved-id");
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

  it("ignores stale overlapping calls, AbortError rejections, and updates after unmount", async () => {
    const { result, unmount } = renderHook(() => useAsyncAction());

    let rejectFirst: ((err: unknown) => void) | undefined;
    const firstPromise = new Promise<string>((_, reject) => {
      rejectFirst = reject;
    });

    let resolveSecond: ((value: string) => void) | undefined;
    const secondPromise = new Promise<string>((resolve) => {
      resolveSecond = resolve;
    });

    let firstRun: Promise<string | undefined> = Promise.resolve(undefined);
    let secondRun: Promise<string | undefined> = Promise.resolve(undefined);

    act(() => {
      firstRun = result.current.run("first", () => firstPromise, { fallback: "First failed" });
    });
    expect(result.current.busyKey).toBe("first");

    act(() => {
      secondRun = result.current.run("second", () => secondPromise, { fallback: "Second failed" });
    });
    expect(result.current.busyKey).toBe("second");

    // Older slow call fails while newer call is still active: must not clear busyKey or set failure.
    await act(async () => {
      rejectFirst?.(new Error("Stale failure"));
      await firstRun;
    });
    expect(result.current.busyKey).toBe("second");
    expect(result.current.failure).toBe("");

    await act(async () => {
      resolveSecond?.("winner");
      expect(await secondRun).toBe("winner");
    });
    expect(result.current.busyKey).toBeNull();

    // AbortError must not set a failure alert
    await act(async () => {
      await result.current.run(
        "abort",
        async () => {
          throw new DOMException("Aborted", "AbortError");
        },
        { fallback: "Should be suppressed" },
      );
    });
    expect(result.current.failure).toBe("");

    // Unmounting while a call settles should not throw or mutate state
    let rejectAfterUnmount: ((err: unknown) => void) | undefined;
    const inflightAfterUnmount = new Promise<void>((_, reject) => {
      rejectAfterUnmount = reject;
    });
    let unmountRun: Promise<void | undefined> = Promise.resolve(undefined);
    act(() => {
      unmountRun = result.current.run("unmount", () => inflightAfterUnmount, {
        fallback: "After unmount",
      });
    });
    unmount();
    await act(async () => {
      rejectAfterUnmount?.(new Error("Late rejection"));
      await unmountRun;
    });
  });

  it("ignores stale successful results resolving out of order and blocks onSuccess after unmount", async () => {
    const { result, unmount } = renderHook(() => useAsyncAction());
    const committed: string[] = [];
    const seenSignals: AbortSignal[] = [];

    let resolveFirst: ((value: string) => void) | undefined;
    const firstPromise = new Promise<string>((resolve) => {
      resolveFirst = resolve;
    });
    let resolveSecond: ((value: string) => void) | undefined;
    const secondPromise = new Promise<string>((resolve) => {
      resolveSecond = resolve;
    });

    let firstRun: Promise<string | undefined> = Promise.resolve(undefined);
    let secondRun: Promise<string | undefined> = Promise.resolve(undefined);

    act(() => {
      firstRun = result.current.run(
        "first",
        ({ signal }) => {
          seenSignals.push(signal);
          return firstPromise;
        },
        {
          fallback: "First failed",
          onSuccess: (val) => {
            committed.push(`first:${val}`);
            result.current.setNotice(`Committed ${val}`);
          },
        },
      );
    });
    expect(seenSignals[0]?.aborted).toBe(false);

    act(() => {
      secondRun = result.current.run(
        "second",
        ({ signal }) => {
          seenSignals.push(signal);
          return secondPromise;
        },
        {
          fallback: "Second failed",
          onSuccess: (val) => {
            committed.push(`second:${val}`);
            result.current.setNotice(`Committed ${val}`);
          },
        },
      );
    });
    // Starting a newer call aborts the superseded call's AbortSignal
    expect(seenSignals[0]?.aborted).toBe(true);
    expect(seenSignals[1]?.aborted).toBe(false);

    // Second request resolves first; UI updates with "second"
    await act(async () => {
      resolveSecond?.("new-value");
      expect(await secondRun).toBe("new-value");
    });
    expect(committed).toEqual(["second:new-value"]);
    expect(result.current.notice).toBe("Committed new-value");
    expect(result.current.busyKey).toBeNull();

    // First (stale) request resolves later with success: must return undefined and NOT overwrite UI state
    await act(async () => {
      resolveFirst?.("stale-value");
      expect(await firstRun).toBeUndefined();
    });
    expect(committed).toEqual(["second:new-value"]);
    expect(result.current.notice).toBe("Committed new-value");

    // Unmounting while a successful async task is in flight aborts its signal and blocks onSuccess
    let resolveUnmounted: ((value: string) => void) | undefined;
    const unmountedPromise = new Promise<string>((resolve) => {
      resolveUnmounted = resolve;
    });
    let unmountedSignal: AbortSignal | undefined;
    let unmountSuccessRun: Promise<string | undefined> = Promise.resolve(undefined);

    act(() => {
      unmountSuccessRun = result.current.run(
        "unmount-ok",
        ({ signal }) => {
          unmountedSignal = signal;
          return unmountedPromise;
        },
        {
          fallback: "Failed",
          onSuccess: (val) => {
            committed.push(`unmounted:${val}`);
          },
        },
      );
    });
    expect(unmountedSignal?.aborted).toBe(false);

    unmount();
    expect(unmountedSignal?.aborted).toBe(true);

    await act(async () => {
      resolveUnmounted?.("late-success");
      expect(await unmountSuccessRun).toBeUndefined();
    });
    expect(committed).toEqual(["second:new-value"]);
  });
});
