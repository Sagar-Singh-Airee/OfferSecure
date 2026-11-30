import { useCallback, useEffect, useRef, useState } from "react";
import { toErrorMessage } from "../utils/format";

interface AsyncActionContext {
  signal: AbortSignal;
  isCurrent: () => boolean;
}

interface RunAsyncOptions<T = unknown> {
  /** Fallback error message when a thrown value has no message string. */
  fallback: string;
  /** Preserve existing notice banner instead of clearing it at action start. */
  keepNotice?: boolean;
  /**
   * Optional state-commit callback invoked strictly when this request settles while
   * the component is still mounted and no newer request has superseded it.
   */
  onSuccess?: (result: T) => void | Promise<void>;
}

export interface AsyncActionState {
  /** Key of the currently executing action, or null when idle. */
  busyKey: string | null;
  /** Confirmation/status message produced by the last action. */
  notice: string;
  /** Error message produced by the last failed action. */
  failure: string;
  setNotice: (message: string) => void;
  setFailure: (message: string) => void;
  clearMessages: () => void;
  /**
   * Executes an async task while aborting superseded runs and blocking stale/unmounted
   * return values, `onSuccess` callbacks, error banners, and busy-state resets.
   */
  run: <T>(
    key: string,
    fn: (context: AsyncActionContext) => Promise<T>,
    options: RunAsyncOptions<T>,
  ) => Promise<T | undefined>;
}

function isAbortError(err: unknown): boolean {
  return err instanceof DOMException && err.name === "AbortError";
}

/**
 * Race-safe and unmount-safe hook for asynchronous form submissions and API mutations.
 */
export function useAsyncAction(): AsyncActionState {
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [notice, setNotice] = useState("");
  const [failure, setFailure] = useState("");
  const mountedRef = useRef(true);
  const latestCallIdRef = useRef(0);
  const activeControllerRef = useRef<AbortController | null>(null);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      latestCallIdRef.current += 1;
      activeControllerRef.current?.abort();
      activeControllerRef.current = null;
    };
  }, []);

  const clearMessages = useCallback(() => {
    latestCallIdRef.current += 1;
    activeControllerRef.current?.abort();
    activeControllerRef.current = null;
    if (!mountedRef.current) return;
    setNotice("");
    setFailure("");
  }, []);

  const run = useCallback(
    async <T,>(
      key: string,
      fn: (context: AsyncActionContext) => Promise<T>,
      options: RunAsyncOptions<T>,
    ): Promise<T | undefined> => {
      activeControllerRef.current?.abort();
      const controller = new AbortController();
      activeControllerRef.current = controller;
      const callId = ++latestCallIdRef.current;
      const isCurrent = (): boolean =>
        mountedRef.current && callId === latestCallIdRef.current && !controller.signal.aborted;

      if (mountedRef.current) {
        setBusyKey(key);
        setFailure("");
        if (!options.keepNotice) {
          setNotice("");
        }
      }
      try {
        const result = await fn({ signal: controller.signal, isCurrent });
        if (!isCurrent()) {
          return undefined;
        }
        if (options.onSuccess) {
          await options.onSuccess(result);
        }
        return isCurrent() ? result : undefined;
      } catch (err) {
        if (!isCurrent() || isAbortError(err)) {
          return undefined;
        }
        setFailure(toErrorMessage(err, options.fallback));
        return undefined;
      } finally {
        if (activeControllerRef.current === controller) {
          activeControllerRef.current = null;
        }
        if (mountedRef.current && callId === latestCallIdRef.current) {
          setBusyKey(null);
        }
      }
    },
    [],
  );

  return {
    busyKey,
    notice,
    failure,
    setNotice,
    setFailure,
    clearMessages,
    run,
  };
}
