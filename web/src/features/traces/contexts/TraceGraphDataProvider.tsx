/**
 * TraceGraphDataContext - Provides agent graph data for visualization.
 *
 * Purpose:
 * - Fetches agent graph data once and shares across components
 * - Computes isGraphViewAvailable for UI conditionals
 * - Avoids duplicate fetches in header and graph components
 */

import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  type ReactNode,
} from "react";
import { api } from "@/src/utils/api";
import type { AgentGraphDataResponse } from "@/src/features/trace-graph-view/types";
import { useReadPath } from "@/src/features/events/hooks/useReadPath";
import {
  MAX_NODES_FOR_GRAPH_UI,
  resolveGraphAvailability,
  type GraphAvailability,
} from "@/src/features/traces/fns/graphAvailability";
import { isTooLargeQueryError } from "@/src/features/traces/fns/isTooLargeQueryError";
import { useLatched } from "@/src/hooks/useLatched";
import { type TraceTarget } from "../types/traceScope";

interface TraceGraphDataContextValue {
  /** Agent graph data for visualization */
  agentGraphData: AgentGraphDataResponse[];
  /** Whether graph view is available (more than one node, not too large) */
  isGraphViewAvailable: boolean;
  /** The same answer plus the reason, for the disabled Graph segment. */
  graphAvailability: GraphAvailability;
  /**
   * A "real" agent graph (agentic observation types or LangGraph metadata) —
   * shown expanded by default. Traces that only qualify via the >1-node rule
   * get a collapsed-by-default graph panel instead.
   */
  isAgentGraph: boolean;
  /** Whether data is currently loading */
  isLoading: boolean;
  /** Whether the active graph query failed */
  isError: boolean;
  /** Whether the active graph query failed with a 422 / size limit error */
  isTooLargeError: boolean;
  /** Whether a retry fetch is currently in flight after an error */
  isRetrying: boolean;
  /** Refetch the active graph query */
  refetch: () => void;
}

const TraceGraphDataContext = createContext<TraceGraphDataContextValue | null>(
  null,
);

export function useTraceGraphData(): TraceGraphDataContextValue {
  const context = useContext(TraceGraphDataContext);
  if (!context) {
    throw new Error(
      "useTraceGraphData must be used within a TraceGraphDataProvider",
    );
  }
  return context;
}

interface TraceGraphDataProviderProps {
  children: ReactNode;
  projectId: string;
  target: TraceTarget;
  observations: Array<{ startTime: Date; id?: string; traceId?: string }>;
}

export function TraceGraphDataProvider({
  children,
  projectId,
  target,
  observations,
}: TraceGraphDataProviderProps) {
  const { isV4 } = useReadPath();
  const traceId = target.type === "trace" ? target.traceId : undefined;
  const sessionId = target.type === "session" ? target.sessionId : undefined;

  // Skip graph data entirely for large traces to avoid performance issues
  const exceedsThreshold = observations.length >= MAX_NODES_FOR_GRAPH_UI;

  // Calculate time bounds using loop to avoid stack overflow from spread operator
  // Math.min(...array) with 10k+ elements can exceed JavaScript call stack limit
  const { minStartTime, maxStartTime } = useMemo(() => {
    if (exceedsThreshold || observations.length === 0) {
      return { minStartTime: null, maxStartTime: null };
    }

    let minTime = Infinity;
    let maxTime = 0;
    for (const obs of observations) {
      const t = obs.startTime.getTime();
      if (t < minTime) minTime = t;
      if (t > maxTime) maxTime = t;
    }

    return {
      minStartTime: new Date(minTime).toISOString(),
      maxStartTime: new Date(maxTime).toISOString(),
    };
  }, [observations, exceedsThreshold]);

  const queryEnabled =
    !exceedsThreshold &&
    observations.length > 0 &&
    minStartTime !== null &&
    maxStartTime !== null;

  const queryInput = {
    projectId,
    traceId: traceId ?? "",
    minStartTime: minStartTime ?? "",
    maxStartTime: maxStartTime ?? "",
  };

  const queryOptions = {
    refetchOnWindowFocus: false,
    refetchOnMount: false,
    refetchOnReconnect: false,
    staleTime: 50 * 60 * 1000, // 50 minutes
    meta: {
      silentAllErrors: true,
    },
  };

  // Beta OFF: Query from observations table (existing behavior)
  const tracesQuery = api.traces.getAgentGraphData.useQuery(queryInput, {
    ...queryOptions,
    enabled: queryEnabled && !isV4 && !sessionId,
  });

  // Beta ON: Query from events table (v4)
  const eventsQuery = api.events.getAgentGraphData.useQuery(queryInput, {
    ...queryOptions,
    enabled: queryEnabled && isV4 && !sessionId,
  });

  const sessionQuery = api.sessions.agentGraphDataForSessionFromEvents.useQuery(
    { ...queryInput, sessionId: sessionId ?? "" },
    { ...queryOptions, enabled: queryEnabled && isV4 && !!sessionId },
  );

  // Use appropriate query based on beta toggle
  const query = (() => {
    if (sessionId) return sessionQuery;
    return isV4 ? eventsQuery : tracesQuery;
  })();

  const agentGraphData = useMemo(() => {
    if (!sessionId) return query.data ?? [];
    const counts = new Map<string, number>();
    const loaded = new Set<string>();
    for (const observation of observations) {
      if (!observation.id || !observation.traceId) continue;
      counts.set(observation.id, (counts.get(observation.id) ?? 0) + 1);
      loaded.add(`${observation.traceId}:${observation.id}`);
    }
    return (sessionQuery.data ?? [])
      .filter((record) => loaded.has(`${record.traceId}:${record.id}`))
      .map((record) => ({
        ...record,
        id:
          (counts.get(record.id) ?? 0) > 1
            ? `${record.traceId}:${record.id}`
            : record.id,
        parentObservationId:
          record.parentObservationId &&
          (counts.get(record.parentObservationId) ?? 0) > 1
            ? `${record.traceId}:${record.parentObservationId}`
            : record.parentObservationId,
      }));
  }, [query.data, sessionQuery.data, sessionId, observations]);

  const graphErrorKey = sessionId
    ? `session:${sessionId}`
    : `${isV4 ? "v4" : "v3"}:trace:${traceId ?? ""}`;
  const rawIsError = query.isError;
  const isFetchingGraph = query.isFetching;
  // Hold the error across an in-place retry: TanStack Query v5 resets an errored
  // query with no data back to `pending` (`isError: false`) while refetching.
  const latchedErrorKey = useLatched(
    rawIsError ? graphErrorKey : null,
    isFetchingGraph,
  );
  const isRetrying = isFetchingGraph && latchedErrorKey === graphErrorKey;
  const isError = rawIsError || isRetrying;
  const isTooLargeError =
    rawIsError &&
    isTooLargeQueryError(query.error, { requireSizeMessage: true });
  const isLoading = query.isLoading && !isRetrying;

  const { refetch: refetchTraces } = tracesQuery;
  const { refetch: refetchEvents } = eventsQuery;
  const { refetch: refetchSession } = sessionQuery;
  const refetch = useCallback(() => {
    if (sessionId) {
      refetchSession();
      return;
    }
    if (isV4) {
      refetchEvents();
      return;
    }
    refetchTraces();
  }, [sessionId, isV4, refetchSession, refetchEvents, refetchTraces]);

  const graphAvailability = useMemo<GraphAvailability>(() => {
    if (exceedsThreshold) {
      return { available: false, reason: "too-large" };
    }
    return resolveGraphAvailability(agentGraphData);
  }, [exceedsThreshold, agentGraphData]);
  const isGraphViewAvailable = graphAvailability.available;
  const isAgentGraph =
    graphAvailability.available && graphAvailability.isAgentGraph;

  const value = useMemo<TraceGraphDataContextValue>(
    () => ({
      agentGraphData,
      isGraphViewAvailable,
      graphAvailability,
      isAgentGraph,
      isLoading,
      isError,
      isTooLargeError,
      isRetrying,
      refetch,
    }),
    [
      agentGraphData,
      isGraphViewAvailable,
      graphAvailability,
      isAgentGraph,
      isLoading,
      isError,
      isTooLargeError,
      isRetrying,
      refetch,
    ],
  );

  return (
    <TraceGraphDataContext.Provider value={value}>
      {children}
    </TraceGraphDataContext.Provider>
  );
}
