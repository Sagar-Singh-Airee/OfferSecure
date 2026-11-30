import { useCallback, useEffect, useRef, useState } from "react";
import { toErrorMessage } from "../utils/format";

export interface RunAsyncOptions {
  /** Fallback error message when a thrown value has no message string. */
  fallback: string;
  /** Preserve existing notice banner instead of clearing it at action start. */
  keepNotice?: boolean;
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
   * Executes an async task while guarding against unmounted updates and stale overlapping races.
   */
  run: <T>(key: string, fn: () => Promise<T>, options: RunAsyncOptions) => Promise<T | undefined>;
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

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const clearMessages = useCallback(() => {
    latestCallIdRef.current += 1;
    if (!mountedRef.current) return;
    setNotice("");
    setFailure("");
  }, []);

  const run = useCallback(
    async <T,>(key: string, fn: () => Promise<T>, options: RunAsyncOptions): Promise<T | undefined> => {
      const callId = ++latestCallIdRef.current;
      if (mountedRef.current) {
        setBusyKey(key);
        setFailure("");
        if (!options.keepNotice) {
          setNotice("");
        }
      }
      try {
        return await fn();
      } catch (err) {
        if (!mountedRef.current || callId !== latestCallIdRef.current || isAbortError(err)) {
          return undefined;
        }
        setFailure(toErrorMessage(err, options.fallback));
        return undefined;
      } finally {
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
