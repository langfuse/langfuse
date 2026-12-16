import { useState } from "react";
import { agentReadPool } from "../lib/agentReadPool";
import { useQueries } from "@tanstack/react-query";
import { type AbsoluteTimeRange } from "@langfuse/shared";
import { api } from "@/src/utils/api";
import { AGENT_TRACE_ID_FILTER } from "../lib/agentQueries";
import { agentTimeFilter } from "./useAgentDiscovery";

export type AgentListMeasure = "traces" | "runs";

/**
 * Whole-period number per agent name, read up front so a list can sort by it:
 * distinct traces, or recorded execution starts.
 */
export function useAgentListCounts(
  projectId: string,
  names: string[],
  range: AbsoluteTimeRange,
  measure: AgentListMeasure,
  enabled = true,
) {
  const utils = api.useUtils();
  const [run] = useState(agentReadPool);
  const queries = useQueries({
    queries: names.map((name) => ({
      queryKey: [
        "agents:list-count",
        projectId,
        measure,
        name,
        range.from.getTime(),
        range.to.getTime(),
      ],
      enabled,
      retry: 1,
      staleTime: 60000,
      refetchOnWindowFocus: false,
      meta: { silentAllErrors: true },
      queryFn: ({ signal }: { signal: AbortSignal }) =>
        run(async () => {
          const counted = await utils.client.events.countAll.query(
            {
              projectId,
              agentScope:
                measure === "runs" ? { name, requireRun: true } : { name },
              filter: [...agentTimeFilter(range), ...AGENT_TRACE_ID_FILTER],
              searchQuery: null,
              searchType: ["id", "content"],
              orderBy: null,
            },
            { signal, context: { skipBatch: true } },
          );
          return (
            (measure === "runs"
              ? counted.totalCount
              : counted.uniqueTraceCount) ?? null
          );
        }, signal),
    })),
  });
  const data = new Map<string, number>();
  queries.forEach((q, i) => {
    if (q.data != null) data.set(names[i]!, q.data);
  });
  return {
    data,
    isPending: queries.some((q) => q.isPending),
    isError: queries.some((q) => q.isError),
    retry: () => {
      for (const q of queries) if (q.isError) q.refetch();
    },
  };
}
