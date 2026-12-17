import { type AbsoluteTimeRange } from "@langfuse/shared";
import { api } from "@/src/utils/api";
import { agentQuery } from "../lib/agentQueries";

/** p95 latency of an agent's recorded runs over the period, in milliseconds; null when no run was timed. */
export function useAgentLatencyP95(
  projectId: string,
  name: string,
  range: AbsoluteTimeRange,
) {
  const query = api.dashboard.executeQuery.useQuery(
    {
      projectId,
      agentScope: { name, selection: "recorded" },
      version: "v2",
      query: agentQuery(range, "latency"),
    },
    {
      staleTime: 60_000,
      retry: 1,
      meta: { silentAllErrors: true },
      trpc: { context: { skipBatch: true } },
    },
  );
  const p95 = query.data?.[0]?.p95_latency;
  return {
    isPending: query.isPending,
    data: p95 === null || p95 === undefined ? null : Number(p95),
  };
}
