import { useCallback, useState } from "react";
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
   * Executes an async task while tracking keyed busy state and surfacing errors consistently.
   */
  run: <T>(key: string, fn: () => Promise<T>, options: RunAsyncOptions) => Promise<T | undefined>;
}

/**
 * Shared state hook for asynchronous form submissions and API mutations across workspace pages.
 * Eliminates duplicated try/catch/finally busy & status boilerplate.
 */
export function useAsyncAction(): AsyncActionState {
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [notice, setNotice] = useState("");
  const [failure, setFailure] = useState("");

  const clearMessages = useCallback(() => {
    setNotice("");
    setFailure("");
  }, []);

  const run = useCallback(
    async <T,>(key: string, fn: () => Promise<T>, options: RunAsyncOptions): Promise<T | undefined> => {
      setBusyKey(key);
      setFailure("");
      if (!options.keepNotice) {
        setNotice("");
      }
      try {
        return await fn();
      } catch (err) {
        setFailure(toErrorMessage(err, options.fallback));
        return undefined;
      } finally {
        setBusyKey(null);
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
