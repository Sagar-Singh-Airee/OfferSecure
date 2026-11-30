import { type FormEvent, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { offersApi } from "../api";
import { useAsyncAction } from "./useAsyncAction";

/**
 * Shared React Query hook for loading the authenticated candidate/HR offer vault list.
 */
export function useOffersQuery(token: string) {
  return useQuery({
    queryKey: ["offers"],
    queryFn: ({ signal }) => offersApi.list(token, undefined, signal),
  });
}

/**
 * Shared sender-identifier lookup hook backing both candidate screening and restricted verifier queries.
 */
export function useSenderLookup<T>(
  fallback: string,
  fetcher: (identifier: string, signal: AbortSignal) => Promise<T>,
) {
  const [identifier, setIdentifier] = useState("");
  const [data, setData] = useState<T | null>(null);
  const { busyKey, failure, run } = useAsyncAction();

  async function submitLookup(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    await run("lookup", ({ signal }) => fetcher(identifier, signal), {
      fallback,
      onSuccess: (result) => {
        setData(result);
      },
    });
  }

  return {
    identifier,
    setIdentifier,
    data,
    busy: busyKey === "lookup",
    failure,
    submitLookup,
  };
}
