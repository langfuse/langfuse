import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { type AbsoluteTimeRange } from "@langfuse/shared";
import { api } from "@/src/utils/api";
import { AGENT_TRACE_ID_FILTER } from "../lib/agentQueries";
import { agentTimeFilter } from "./useAgentDiscovery";

const PARALLEL_READS = 2;
// One read per agent: cached, retried once, and quiet so a failure reports once for the whole list.
const READ_OPTIONS = {
  staleTime: 60_000,
  retry: 1,
  meta: { silentAllErrors: true },
  trpc: { context: { skipBatch: true } },
};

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
  const read = (name: string) =>
    utils.events.countAll.fetch(
      {
        projectId,
        agentScope: measure === "runs" ? { name, requireRun: true } : { name },
        filter: [...agentTimeFilter(range), ...AGENT_TRACE_ID_FILTER],
        searchQuery: null,
        searchType: ["id", "content"],
        orderBy: null,
      },
      READ_OPTIONS,
    );
  return useQuery({
    queryKey: [
      "agents:list-counts",
      projectId,
      measure,
      names,
      range.from.getTime(),
      range.to.getTime(),
    ],
    enabled: enabled && names.length > 0,
    retry: false,
    refetchOnWindowFocus: false,
    // A longer or narrower list keeps the counts it already has while the rest load.
    placeholderData: keepPreviousData,
    queryFn: async () => {
      const counts = new Map<string, number>();
      for (let start = 0; start < names.length; start += PARALLEL_READS) {
        const chunk = names.slice(start, start + PARALLEL_READS);
        const results = await Promise.all(
          chunk.map(async (name) => {
            const counted = await read(name);
            return measure === "runs"
              ? counted.totalCount
              : counted.uniqueTraceCount;
          }),
        );
        chunk.forEach((name, index) => counts.set(name, results[index] ?? 0));
      }
      return counts;
    },
  });
}
