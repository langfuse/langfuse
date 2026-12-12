import { useState } from "react";
import { hashKey } from "@tanstack/react-query";
import {
  type AbsoluteTimeRange,
  type FilterState,
  type TracingSearchType,
} from "@langfuse/shared";
import { dashboardQuery } from "@langfuse/shared/query";
import { api, type RouterInputs } from "@/src/utils/api";
import { useScheduledDashboardExecuteQuery } from "@/src/features/dashboard/hooks/DashboardQuerySchedulerProvider";
import { AGENT_TRACE_ID_FILTER } from "../lib/agentQueries";
import { agentTimeFilter } from "./useAgentDiscovery";

/** Uses the native count endpoint and the existing dashboard request scheduler. */
export function useAgentRunSummary({
  projectId,
  name,
  range,
  filters = [],
  searchQuery = null,
  searchType = ["id", "content"],
  enabled = true,
  queryId,
}: {
  projectId: string;
  name: string;
  range: AbsoluteTimeRange;
  filters?: FilterState;
  searchQuery?: string | null;
  searchType?: TracingSearchType[];
  enabled?: boolean;
  queryId?: string;
}) {
  const utils = api.useUtils();
  const [attempt, setAttempt] = useState(0);
  const base: RouterInputs["events"]["countAll"] = {
    projectId,
    agentScope: { name, requireRun: true },
    filter: [...filters, ...agentTimeFilter(range), ...AGENT_TRACE_ID_FILTER],
    searchQuery,
    searchType,
    orderBy: null,
  };
  // The custom transport owns the count semantics; this window also scopes its cache and scheduler.
  const query = dashboardQuery("v2", "observations", {
    dimensions: [],
    metrics: [{ measure: "count", aggregation: "count" }],
    filters: [],
    timeDimension: null,
    fromTimestamp: range.from.toISOString(),
    toTimestamp: range.to.toISOString(),
    orderBy: null,
  });
  const prefix = queryId ?? "agents:summary:" + hashKey([projectId, name]);
  const recorded = useScheduledDashboardExecuteQuery(
    { projectId, version: "v2", query },
    {
      queryId: prefix + ":recorded",
      enabled,
      refreshKey: attempt,
      retry: 1,
      fetchQuery: {
        key: "agents:native-count:" + hashKey([base]),
        fetch: async () => [
          await utils.client.events.countAll.query(base, {
            context: { skipBatch: true },
          }),
        ],
      },
    },
  );
  return {
    data:
      recorded.isSuccess && recorded.data
        ? { total: Number(recorded.data[0]?.totalCount ?? 0) }
        : undefined,
    isPending: recorded.isPending,
    isFetching: recorded.fetchStatus === "fetching",
    isError: recorded.isError,
    retry: () => setAttempt((value) => value + 1),
  };
}
