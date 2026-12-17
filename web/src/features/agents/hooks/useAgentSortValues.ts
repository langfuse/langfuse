import { useQuery } from "@tanstack/react-query";
import { type AbsoluteTimeRange } from "@langfuse/shared";
import { api } from "@/src/utils/api";
import { AGENT_TRACE_ID_FILTER, agentQuery } from "../lib/agentQueries";
import { agentTimeFilter } from "./useAgentDiscovery";

const PARALLEL_READS = 2;
// One read per agent: cached, retried once, and quiet so a failure reports once for the whole list.
const READ_OPTIONS = {
  staleTime: 60_000,
  retry: 1,
  meta: { silentAllErrors: true },
  trpc: { context: { skipBatch: true } },
};

/**
 * The number a list sorts by, per agent name: recorded generation cost, or the start of the
 * latest run. Read only while that sort is picked; an agent without a value has no entry.
 */
export function useAgentSortValues(
  projectId: string,
  names: string[],
  range: AbsoluteTimeRange,
  sort: "cost" | "lastRun" | null,
) {
  const utils = api.useUtils();
  const cost = async (name: string) => {
    const rows = await utils.dashboard.executeQuery.fetch(
      {
        projectId,
        agentScope: { name, selection: "attributed" },
        version: "v2",
        query: agentQuery(range, "cost"),
      },
      READ_OPTIONS,
    );
    const priced = rows.filter((row) => row.costType === "total");
    return priced.length === 0
      ? undefined
      : priced.reduce(
          (total, row) => total + Number(row.sum_costByType ?? 0),
          0,
        );
  };
  const lastRun = async (name: string) => {
    const latest = await utils.events.all.fetch(
      {
        projectId,
        agentScope: { name, selection: "runs" },
        filter: [...agentTimeFilter(range), ...AGENT_TRACE_ID_FILTER],
        searchQuery: null,
        searchType: ["id", "content"],
        orderBy: { column: "startTime", order: "DESC" },
        page: 1,
        limit: 1,
      },
      READ_OPTIONS,
    );
    return latest.observations[0]?.startTime.getTime();
  };
  const sortScope = JSON.stringify([
    projectId,
    sort,
    range.from.getTime(),
    range.to.getTime(),
  ]);
  return useQuery({
    queryKey: ["agents:sort-values", sortScope, names],
    // Keep known rows in order as names load, but never rank a new scope with old values.
    placeholderData: (previous, query) =>
      query?.queryKey[1] === sortScope ? previous : undefined,
    enabled: sort !== null && names.length > 0,
    retry: false,
    refetchOnWindowFocus: false,
    queryFn: async () => {
      const read = sort === "cost" ? cost : lastRun;
      const values = new Map<string, number>();
      for (let start = 0; start < names.length; start += PARALLEL_READS) {
        const chunk = names.slice(start, start + PARALLEL_READS);
        const results = await Promise.all(chunk.map(read));
        chunk.forEach((name, index) => {
          const value = results[index];
          if (value !== undefined) values.set(name, value);
        });
      }
      return values;
    },
  });
}
