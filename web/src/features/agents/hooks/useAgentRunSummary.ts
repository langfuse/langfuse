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
import { summarizeAgentRuns } from "../lib/agentRunSummary";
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
    agentScope: { name },
    filter: [...filters, ...agentTimeFilter(range), ...AGENT_TRACE_ID_FILTER],
    searchQuery,
    searchType,
    orderBy: null,
  };
  const recordedInput: typeof base = {
    ...base,
    filter: [
      ...(base.filter ?? []),
      {
        type: "boolean",
        column: "requireAgentRun",
        operator: "=",
        value: true,
      },
    ],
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
  const all = useScheduledDashboardExecuteQuery(
    { projectId, version: "v2", query },
    {
      queryId: prefix + ":named",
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
  const recorded = useScheduledDashboardExecuteQuery(
    { projectId, version: "v2", query },
    {
      queryId: prefix + ":recorded",
      enabled,
      refreshKey: attempt,
      retry: 1,
      fetchQuery: {
        key: "agents:native-count:" + hashKey([recordedInput]),
        fetch: async () => [
          await utils.client.events.countAll.query(recordedInput, {
            context: { skipBatch: true },
          }),
        ],
      },
    },
  );
  const counts = (rows: Record<string, unknown>[]) => ({
    totalCount: Number(rows[0]?.totalCount ?? 0),
    uniqueTraceCount: Number(rows[0]?.uniqueTraceCount ?? 0),
  });
  return {
    data:
      all.isSuccess && recorded.isSuccess && all.data && recorded.data
        ? summarizeAgentRuns(counts(all.data), counts(recorded.data))
        : undefined,
    isPending: all.isPending || recorded.isPending,
    isFetching:
      all.fetchStatus === "fetching" || recorded.fetchStatus === "fetching",
    isError: all.isError || recorded.isError,
    retry: () => setAttempt((value) => value + 1),
  };
}
