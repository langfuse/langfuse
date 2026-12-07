import {
  homeScoreInput,
  homeScoreRows,
} from "@/src/features/dashboard-blocks/multi-query/homeScoreAggregate";
import { getScoreAggregateV2 } from "@/src/features/dashboard/server/dashboard-router";
import { planNotebookChart } from "../../fns/planNotebookChart";
import { executeQuery } from "@langfuse/shared/query/server";
import { getObservationsV2FromEventsTableForPublicApi } from "@langfuse/shared/src/server";
import { TRPCError } from "@trpc/server";
import {
  type AccessAuditRecorder,
  observationRefs,
} from "@/src/features/audit-logs/server/auditedQuery";
import { clampToDataAccessDays } from "@/src/features/entitlements/server/hasEntitlementLimit";
import { type NotebookBlock } from "../../schema";

type AccessPlan = Parameters<typeof clampToDataAccessDays>[0]["plan"];
type TableProps = Extract<NotebookBlock, { schema: "table@1" }>["props"];
type LiveTableProps = Extract<TableProps, { source: unknown }>;

const queryOptions = { clickhouseSettings: { max_execution_time: 25 } };

export async function queryNotebookChart(
  projectId: string,
  block: Extract<NotebookBlock, { schema: "chart@1" }>,
  plan: AccessPlan,
) {
  const { fromTimestamp, toTimestamp } = block.props.timeRange;
  const { effectiveFromTimestamp } = clampToDataAccessDays({
    plan,
    fromTimestamp,
  });
  const { queries } = planNotebookChart(block);
  if (
    effectiveFromTimestamp &&
    effectiveFromTimestamp >= new Date(toTimestamp)
  ) {
    return queries.map(() => []);
  }
  return Promise.all(
    queries.map(async ({ query, version, homeScoreFilters }) => {
      const effectiveQuery = {
        ...query,
        fromTimestamp:
          effectiveFromTimestamp?.toISOString() ?? query.fromTimestamp,
      };
      if (homeScoreFilters) {
        const { filter } = homeScoreInput(
          projectId,
          version,
          effectiveQuery,
          homeScoreFilters,
        );
        const rows = await getScoreAggregateV2({
          projectId,
          filter,
          executionOptions: queryOptions,
        });
        return homeScoreRows(effectiveQuery, rows);
      }
      return executeQuery(
        projectId,
        effectiveQuery,
        version,
        version === "v2",
        queryOptions,
      );
    }),
  );
}

export async function queryNotebookTable({
  projectId,
  source: { query },
  columns,
  plan,
  audit,
}: Pick<LiveTableProps, "source" | "columns"> & {
  projectId: string;
  plan: AccessPlan;
  audit: AccessAuditRecorder;
}) {
  const now = new Date();
  const from = new Date(now.getTime() - query.lookbackHours * 3_600_000);
  const { effectiveFromTimestamp } = clampToDataAccessDays({
    plan,
    fromTimestamp: from,
    now,
  });
  if (effectiveFromTimestamp && effectiveFromTimestamp >= now) return [];
  const rows = await getObservationsV2FromEventsTableForPublicApi(
    {
      projectId,
      page: 0,
      limit: query.limit,
      name: query.name,
      // Advanced filters replace simple parameters on the same field.
      advancedFilters: [
        ...(query.filters ?? []),
        {
          column: "startTime",
          type: "datetime",
          operator: ">=",
          value: effectiveFromTimestamp ?? from,
        },
        {
          column: "startTime",
          type: "datetime",
          operator: "<",
          value: now,
        },
      ],
      fields: ["core", "basic"],
    },
    queryOptions,
  );
  const returned = rows.slice(0, query.limit);
  audit.refs(observationRefs(returned));
  audit.count(returned.length);
  return returned.map((row) => ({
    id: JSON.stringify([row.traceId, row.id]),
    cells: columns.map(({ field }) => {
      const value = row[field];
      return value instanceof Date ? value.toISOString() : String(value ?? "");
    }),
  }));
}
