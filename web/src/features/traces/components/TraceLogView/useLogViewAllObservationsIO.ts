/**
 * Hook for on-demand batch-loading all observation I/O data.
 *
 * IMPORTANT: This hook does NOT fetch data automatically.
 * Call `loadAllData()` to trigger fetching when needed (e.g., copy button click).
 *
 * This avoids creating 10k+ queries on mount which would freeze the browser.
 */

import { useState, useCallback, useMemo } from "react";
import { useQueryClient } from "@tanstack/react-query";
import chunk from "lodash/chunk";
import { api, shouldRetryResourceQuery } from "@/src/utils/api";
import { TRACE_VIEW_CONFIG } from "@/src/features/traces/constants/traceViewConfig";
import { type FlatLogItem } from "./log-view-types";
import { formatDisplayName } from "./log-view-formatters";

// Max concurrent requests when loading all observation data
const FETCH_CONCURRENCY = TRACE_VIEW_CONFIG.logView.batchFetch.concurrency;

interface UseLogViewAllObservationsIOParams {
  items: FlatLogItem[];
  traceId: string;
  projectId: string;
}

export interface ObservationIOData {
  id: string;
  traceId?: string;
  type: string;
  name: string;
  startTime: Date;
  endTime?: Date | null;
  depth: number;
  input?: unknown;
  output?: unknown;
  metadata?: unknown;
}

export interface LoadAllObservationIOResult {
  data: ObservationIOData[];
  failedObservationIds: string[];
}

// A trace refresh can rebuild the tree without changing the rows in Raw.
// Compare the fields used for I/O and display, without walking child trees.
function hasSameObservations(previous: FlatLogItem[], items: FlatLogItem[]) {
  if (previous === items) return true;
  if (previous.length !== items.length) return false;
  return items.every(({ node }, index) => {
    const other = previous[index].node;
    return (
      node === other ||
      (node.id === other.id &&
        node.observationId === other.observationId &&
        node.traceId === other.traceId &&
        node.type === other.type &&
        node.name === other.name &&
        node.depth === other.depth &&
        node.startTime.getTime() === other.startTime.getTime() &&
        node.endTime?.getTime() === other.endTime?.getTime())
    );
  });
}

/**
 * Build the tRPC query key for an observation.
 * Must match the format used by api.observations.byId.useQuery
 */
function getObservationQueryKey(
  observationId: string,
  traceId: string,
  projectId: string,
  startTime: Date,
) {
  return [
    ["observations", "byId"],
    {
      input: { observationId, traceId, projectId, startTime },
      type: "query",
    },
  ];
}

/**
 * Hook for on-demand loading of all observation I/O data.
 *
 * Does NOT auto-fetch. Call `loadAllData()` to trigger.
 *
 * @param params - Items array, traceId, projectId
 * @returns loadAllData function, loading state, data, and error state
 */
export function useLogViewAllObservationsIO({
  items,
  traceId,
  projectId,
}: UseLogViewAllObservationsIOParams) {
  const utils = api.useUtils();
  const queryClient = useQueryClient();

  const [isLoading, setIsLoading] = useState(false);
  const [isError, setIsError] = useState(false);
  const [loaded, setLoaded] = useState<
    | (UseLogViewAllObservationsIOParams & {
        result: LoadAllObservationIOResult;
      })
    | null
  >(null);
  const current = useMemo(() => {
    if (loaded?.projectId !== projectId || loaded.traceId !== traceId) {
      return null;
    }
    return hasSameObservations(loaded.items, items) ? loaded.result : null;
  }, [items, loaded, projectId, traceId]);

  /**
   * Build download data from tree structure + any cached observation I/O.
   * This is synchronous and doesn't fetch new data - only uses what's cached.
   */
  const buildDataFromCache = useCallback((): ObservationIOData[] => {
    return items
      .filter((item) => item.node.type !== "TRACE")
      .map((item) => {
        const baseData: ObservationIOData = {
          id: item.node.observationId ?? item.node.id,
          traceId: item.node.traceId ?? traceId,
          type: item.node.type,
          name: formatDisplayName(item.node),
          startTime: item.node.startTime,
          endTime: item.node.endTime,
          depth: item.node.depth,
        };

        // Check if we have cached I/O data for this observation
        const queryKey = getObservationQueryKey(
          item.node.observationId ?? item.node.id,
          item.node.traceId ?? traceId,
          projectId,
          item.node.startTime,
        );
        const cachedData = queryClient.getQueryData(queryKey) as
          | { input?: unknown; output?: unknown; metadata?: unknown }
          | undefined;

        if (cachedData) {
          if (cachedData.input !== null && cachedData.input !== undefined) {
            baseData.input = cachedData.input;
          }
          if (cachedData.output !== null && cachedData.output !== undefined) {
            baseData.output = cachedData.output;
          }
          if (
            cachedData.metadata !== null &&
            cachedData.metadata !== undefined
          ) {
            baseData.metadata = cachedData.metadata;
          }
        }

        return baseData;
      });
  }, [items, traceId, projectId, queryClient]);

  /**
   * Load all observation I/O data, using cache where available.
   * Only fetches observations not already in React Query cache.
   * Returns the combined data once all fetches complete.
   * Tracks failures and continues downloading remaining observations.
   */
  const loadAllData =
    useCallback(async (): Promise<LoadAllObservationIOResult> => {
      setIsLoading(true);
      setIsError(false);
      setLoaded(null);

      try {
        const observationItems = items.filter(
          (item) => item.node.type !== "TRACE",
        );

        // Separate cached vs uncached items
        const cachedResults: ObservationIOData[] = [];
        const uncachedItems: FlatLogItem[] = [];

        for (const item of observationItems) {
          const queryKey = getObservationQueryKey(
            item.node.observationId ?? item.node.id,
            item.node.traceId ?? traceId,
            projectId,
            item.node.startTime,
          );
          const cachedData = queryClient.getQueryData(queryKey) as
            | { input?: unknown; output?: unknown; metadata?: unknown }
            | undefined;

          if (cachedData) {
            // Build data from cache
            const baseData: ObservationIOData = {
              id: item.node.observationId ?? item.node.id,
              traceId: item.node.traceId ?? traceId,
              type: item.node.type,
              name: formatDisplayName(item.node),
              startTime: item.node.startTime,
              endTime: item.node.endTime,
              depth: item.node.depth,
            };
            if (cachedData.input !== null && cachedData.input !== undefined) {
              baseData.input = cachedData.input;
            }
            if (cachedData.output !== null && cachedData.output !== undefined) {
              baseData.output = cachedData.output;
            }
            if (
              cachedData.metadata !== null &&
              cachedData.metadata !== undefined
            ) {
              baseData.metadata = cachedData.metadata;
            }
            cachedResults.push(baseData);
          } else {
            uncachedItems.push(item);
          }
        }

        // Track failed observation IDs
        const failures: string[] = [];

        // Fetch uncached items in batches to avoid rate limiting
        const itemChunks = chunk(uncachedItems, FETCH_CONCURRENCY);
        const fetchedResults: ObservationIOData[] = [];

        for (const itemChunk of itemChunks) {
          const chunkResults = await Promise.all(
            itemChunk.map(async (item) => {
              try {
                const result = await utils.observations.byId.fetch(
                  {
                    observationId: item.node.observationId ?? item.node.id,
                    traceId: item.node.traceId ?? traceId,
                    projectId,
                    startTime: item.node.startTime,
                  },
                  {
                    retry: shouldRetryResourceQuery,
                    meta: { silentHttpCodes: [401, 404] },
                  },
                );

                const baseData: ObservationIOData = {
                  id: item.node.observationId ?? item.node.id,
                  traceId: item.node.traceId ?? traceId,
                  type: item.node.type,
                  name: formatDisplayName(item.node),
                  startTime: item.node.startTime,
                  endTime: item.node.endTime,
                  depth: item.node.depth,
                };

                if (result.input !== null && result.input !== undefined) {
                  baseData.input = result.input;
                }
                if (result.output !== null && result.output !== undefined) {
                  baseData.output = result.output;
                }
                if (result.metadata !== null && result.metadata !== undefined) {
                  baseData.metadata = result.metadata;
                }

                return baseData;
              } catch {
                // Track failure and return base data without I/O
                failures.push(item.node.id);
                return {
                  id: item.node.observationId ?? item.node.id,
                  traceId: item.node.traceId ?? traceId,
                  type: item.node.type,
                  name: formatDisplayName(item.node),
                  startTime: item.node.startTime,
                  endTime: item.node.endTime,
                  depth: item.node.depth,
                } as ObservationIOData;
              }
            }),
          );
          fetchedResults.push(...chunkResults);
        }

        // Combine cached and fetched results
        const allResults = [...cachedResults, ...fetchedResults];

        // Sort to maintain original item order
        const idOrder = new Map(
          observationItems.map((item, i) => [
            `${item.node.traceId ?? traceId}:${item.node.observationId ?? item.node.id}`,
            i,
          ]),
        );
        allResults.sort(
          (a, b) =>
            (idOrder.get(`${a.traceId ?? traceId}:${a.id}`) ?? 0) -
            (idOrder.get(`${b.traceId ?? traceId}:${b.id}`) ?? 0),
        );

        const result = { data: allResults, failedObservationIds: failures };
        setLoaded({ items, projectId, traceId, result });
        setIsLoading(false);
        return result;
      } catch {
        setIsError(true);
        setIsLoading(false);
        throw new Error("Failed to load observation data");
      }
    }, [items, traceId, projectId, utils, queryClient]);

  return {
    /** Cached/loaded data (null if not yet loaded) */
    data: current?.data ?? null,
    /** Whether data is currently being loaded */
    isLoading,
    /** Whether an error occurred during loading */
    isError,
    /** IDs of observations that failed to load */
    failedObservationIds: current?.failedObservationIds ?? [],
    /** Trigger loading all observation I/O data */
    loadAllData,
    /** Build data from tree + cache without fetching (for virtualized mode) */
    buildDataFromCache,
    /** Total number of observations */
    totalCount: items.filter((item) => item.node.type !== "TRACE").length,
  };
}
