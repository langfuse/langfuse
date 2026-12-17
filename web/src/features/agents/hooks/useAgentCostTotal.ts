import { useQuery } from "@tanstack/react-query";
import { type AbsoluteTimeRange } from "@langfuse/shared";
import { api } from "@/src/utils/api";
import { agentQuery } from "../lib/agentQueries";

const PARALLEL_READS = 2;
// One read per agent: cached, retried once, and quiet so a failure reports once for the whole list.
const READ_OPTIONS = {
  staleTime: 60_000,
  retry: 1,
  meta: { silentAllErrors: true },
  trpc: { context: { skipBatch: true } },
};

/** Recorded generation cost summed over agent names; null when no generation carries a cost. */
export function useAgentCostTotal(
  projectId: string,
  names: string[],
  range: AbsoluteTimeRange,
  enabled: boolean,
) {
  const utils = api.useUtils();
  return useQuery({
    queryKey: [
      "agents:cost-total",
      projectId,
      names,
      range.from.getTime(),
      range.to.getTime(),
    ],
    enabled: enabled && names.length > 0,
    retry: false,
    refetchOnWindowFocus: false,
    queryFn: async () => {
      let spend = 0;
      let pricedCalls = 0;
      for (let start = 0; start < names.length; start += PARALLEL_READS) {
        const results = await Promise.all(
          names.slice(start, start + PARALLEL_READS).map((name) =>
            utils.dashboard.executeQuery.fetch(
              {
                projectId,
                agentScope: { name, selection: "attributed" },
                version: "v2",
                query: agentQuery(range, "cost"),
              },
              READ_OPTIONS,
            ),
          ),
        );
        for (const rows of results)
          for (const row of rows) {
            if (row.costType !== "total") continue;
            spend += Number(row.sum_costByType ?? 0);
            pricedCalls += Number(row.count_count ?? 0);
          }
      }
      return pricedCalls > 0 ? spend : null;
    },
  });
}
