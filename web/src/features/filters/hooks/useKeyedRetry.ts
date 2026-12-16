import { useCallback, useState } from "react";

/**
 * Tracks active user-started retries keyed by serialized query key.
 *
 * Scopes retry state to explicit Retry clicks on a specific query key so
 * switching filters or time ranges — or returning to a key that errored
 * earlier — keeps normal loading/placeholder behavior instead of showing a
 * retry spinner.
 */
export function useKeyedRetryTracker() {
  const [retryingKeys, setRetryingKeys] = useState<ReadonlyMap<string, number>>(
    () => new Map(),
  );

  const trackRetry = useCallback(
    (retryKey: string, refetch: () => Promise<unknown>) => {
      setRetryingKeys((prev) => {
        const next = new Map(prev);
        next.set(retryKey, (next.get(retryKey) ?? 0) + 1);
        return next;
      });
      const runRefetch = async () => {
        try {
          await refetch();
        } catch {
          // React Query surfaces query errors through hook state.
        } finally {
          setRetryingKeys((prev) => {
            const count = prev.get(retryKey) ?? 0;
            if (count <= 0) return prev;
            const next = new Map(prev);
            if (count === 1) {
              next.delete(retryKey);
            } else {
              next.set(retryKey, count - 1);
            }
            return next;
          });
        }
      };
      runRefetch();
    },
    [],
  );

  const isRetryingKey = useCallback(
    (key: string | undefined, isFetching: boolean) =>
      key !== undefined && (retryingKeys.get(key) ?? 0) > 0 && isFetching,
    [retryingKeys],
  );

  return { trackRetry, isRetryingKey };
}

/**
 * Single-key wrapper around `useKeyedRetryTracker` for one query.
 */
export function useKeyedRetry(
  queryKey: string,
  refetch: () => Promise<unknown>,
  isFetching: boolean,
) {
  const { trackRetry, isRetryingKey } = useKeyedRetryTracker();
  const retry = useCallback(() => {
    trackRetry(queryKey, refetch);
  }, [trackRetry, queryKey, refetch]);

  return {
    isRetrying: isRetryingKey(queryKey, isFetching),
    retry,
  };
}
