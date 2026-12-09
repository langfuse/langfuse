import { useState } from "react";
import { useQueries } from "@tanstack/react-query";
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

/** One mounted discovery cycle owns display order; successful facets never move an existing link. */
export function useAgentDiscovery(
  projectId: string,
  scope: string,
  range: AbsoluteTimeRange,
) {
  const utils = api.useUtils();
  const [cycle] = useState(() => {
    let order: string[] = [];
    let persist = (_names: string[]) => {};
    try {
      order = readNameSnapshot(localStorage, scope, Date.now());
      const write = createNameSnapshotWriter(localStorage, scope);
      persist = (names) => write(names, Date.now());
    } catch {
      /* SSR and blocked browser storage use a cold visit. */
    }
    return { order, successful: new Map<AgentNameKey, NameFacet[]>(), persist };
  });
  const queries = useQueries({
    queries: AGENT_NAME_KEYS.map((key) => ({
      queryKey: [
        "agents.names",
        scope,
        key,
        range.from.toISOString(),
        range.to.toISOString(),
      ],
      queryFn: async () => {
        const values = await utils.events.metadataValues
          .fetch(
            { projectId, key, startTimeFilter: agentTimeFilter(range) },
            { trpc: { context: { skipBatch: true } } },
          )
          .catch((error: unknown) => {
            if (accessError(error)) clearAgentNameSnapshots();
            throw error;
          });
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
          const names = cycle.order.filter(
            (name) => fresh.has(name) && !isCappedFacetValue(name),
          );
          cycle.persist(names);
        }
        return values;
      },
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
      cycle.successful.clear();
      await Promise.all(queries.map((query) => query.refetch()));
    },
  };
}
