import { type AbsoluteTimeRange } from "@langfuse/shared";
import { api } from "@/src/utils/api";
import { agentUsersQuery } from "../lib/agentQueries";

/** Distinct users with a recorded start of any agent in the period. */
export function useAgentUserTotal(
  projectId: string,
  range: AbsoluteTimeRange,
  enabled: boolean,
) {
  return api.dashboard.executeQuery.useQuery(
    {
      projectId,
      agentScope: { requireRun: true },
      version: "v2",
      query: agentUsersQuery(range),
    },
    {
      enabled,
      staleTime: 60_000,
      retry: 1,
      refetchOnWindowFocus: false,
      meta: { silentAllErrors: true },
      select: (rows) => Number(rows[0]?.uniq_uniqueUserIds ?? 0),
    },
  );
}
