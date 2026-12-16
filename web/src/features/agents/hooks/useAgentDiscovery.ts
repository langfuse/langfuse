import { useState } from "react";
import { useQueries, useQueryClient } from "@tanstack/react-query";
import { TRPCClientError } from "@trpc/client";
import { api } from "@/src/utils/api";
import { type AbsoluteTimeRange, type TimeFilter } from "@langfuse/shared";
import {
  AGENT_NAME_KEYS,
  mergeAgentNames,
  isCappedFacetValue,
  type NameFacet,
  type AgentNameKey,
} from "../lib/discovery";
import {
  clearAgentNameSnapshots,
  createNameSnapshotWriter,
  readNameSnapshot,
} from "../lib/nameSnapshot";

const accessError = (error: unknown) =>
  error instanceof TRPCClientError &&
  (error.data?.code === "FORBIDDEN" || error.data?.code === "UNAUTHORIZED");

export function agentTimeFilter(range: AbsoluteTimeRange): TimeFilter[] {
  return [
    {
      column: "startTime",
      type: "datetime",
      operator: ">=",
      value: range.from,
    },
    { column: "startTime", type: "datetime", operator: "<=", value: range.to },
  ];
}

export type AgentDiscoveryOptions = {
  enabled?: boolean;
  /** False reads a range other than the scope's own: no stored names shown first, none stored. */
  snapshot?: boolean;
};

/** One mounted discovery cycle owns display order; successful facets never move an existing link. */
export function useAgentDiscovery(
  projectId: string,
  scope: string,
  range: AbsoluteTimeRange,
  { enabled = true, snapshot = true }: AgentDiscoveryOptions = {},
) {
  const utils = api.useUtils();
  const queryClient = useQueryClient();
  const [cycle] = useState(() => {
    let order: string[] = [];
    let persist = (_names: string[]) => {};
    if (snapshot)
      try {
        order = readNameSnapshot(localStorage, scope, Date.now());
        const write = createNameSnapshotWriter(localStorage, scope);
        persist = (names) => write(names, Date.now());
      } catch {
        /* SSR and blocked browser storage use a cold visit. */
      }
    return {
      order,
      successful: new Map<AgentNameKey, NameFacet[]>(),
      persist,
      generation: 0,
    };
  });
  const queryKeys = AGENT_NAME_KEYS.map((key) => [
    "agents.names",
    scope,
    key,
    range.from.toISOString(),
    range.to.toISOString(),
  ]);
  const queries = useQueries({
    queries: AGENT_NAME_KEYS.map((key, index) => ({
      queryKey: queryKeys[index],
      queryFn: async ({ signal }) => {
        const generation = cycle.generation;
        cycle.successful.delete(key);
        const values = await utils.client.events.metadataValues
          .query(
            { projectId, key, startTimeFilter: agentTimeFilter(range) },
            { signal, context: { skipBatch: true } },
          )
          .catch((error: unknown) => {
            if (
              !signal.aborted &&
              generation === cycle.generation &&
              accessError(error)
            )
              clearAgentNameSnapshots();
            throw error;
          });
        if (signal.aborted || generation !== cycle.generation) return values;
        cycle.successful.set(key, values);
        cycle.order = [
          ...new Set([
            ...cycle.order,
            ...values.map((row) => row.value).filter(Boolean),
          ]),
        ];
        if (cycle.successful.size === AGENT_NAME_KEYS.length) {
          const fresh = new Set(
            [...cycle.successful.values()].flatMap((rows) =>
              rows.map((row) => row.value),
            ),
          );
          cycle.order = cycle.order.filter((name) => fresh.has(name));
          cycle.persist(
            cycle.order.filter((name) => !isCappedFacetValue(name)),
          );
        }
        return values;
      },
      enabled,
      staleTime: 60_000,
      gcTime: 5 * 60_000,
      refetchOnMount: "always" as const,
      refetchOnWindowFocus: false,
      retry: (count: number, error: unknown) =>
        count < 1 && !accessError(error),
      meta: { toastOperation: "query.execute" as const },
    })),
  });
  const allSuccessful = cycle.successful.size === AGENT_NAME_KEYS.length;
  const accessDenied = queries.some((query) => accessError(query.error));
  const facets = queries.flatMap((query, index) =>
    query.data ? [{ key: AGENT_NAME_KEYS[index], values: query.data }] : [],
  );
  return {
    names: accessDenied
      ? []
      : mergeAgentNames(cycle.order, facets, !allSuccessful),
    accessDenied,
    isPending: queries.some((query) => query.isPending),
    isRefreshing: queries.some((query) => query.isFetching),
    failed: queries.filter((query) => query.isError).length,
    capped: queries.some((query) => (query.data?.length ?? 0) >= 1000),
    retry: async () => {
      await Promise.all(
        queries
          .filter((query) => query.isError)
          .map((query) => query.refetch()),
      );
    },
    refresh: async () => {
      const generation = ++cycle.generation;
      cycle.successful.clear();
      await Promise.all(
        queryKeys.map((queryKey) =>
          queryClient.cancelQueries({ queryKey, exact: true }),
        ),
      );
      if (generation !== cycle.generation) return;
      await Promise.all(queries.map((query) => query.refetch()));
    },
  };
}
