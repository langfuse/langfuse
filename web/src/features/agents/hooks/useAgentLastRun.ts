import { type AbsoluteTimeRange } from "@langfuse/shared";
import { api } from "@/src/utils/api";
import { AGENT_TRACE_ID_FILTER } from "../lib/agentQueries";
import { agentTimeFilter } from "./useAgentDiscovery";

/** Start of the agent's latest recorded run in the period; null when it has none, undefined while unknown. */
export function useAgentLastRun(
  projectId: string,
  name: string,
  range: AbsoluteTimeRange,
) {
  const latest = api.events.all.useQuery(
    {
      projectId,
      agentScope: { name, requireRun: true },
      filter: [...agentTimeFilter(range), ...AGENT_TRACE_ID_FILTER],
      searchQuery: null,
      searchType: ["id", "content"],
      orderBy: { column: "startTime", order: "DESC" },
      page: 1,
      limit: 1,
    },
    {
      refetchOnWindowFocus: false,
      staleTime: 60_000,
      retry: 1,
      meta: { silentAllErrors: true },
      trpc: { context: { skipBatch: true } },
    },
  );
  if (!latest.isSuccess) return undefined;
  return latest.data.observations[0]?.startTime ?? null;
}
