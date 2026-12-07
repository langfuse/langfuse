import { validateQuery } from "@langfuse/shared/query";
import { executeQuery } from "@langfuse/shared/query/server";
import { getObservationsV2FromEventsTableForPublicApi } from "@langfuse/shared/src/server";
import { TRPCError } from "@trpc/server";
import { env } from "@/src/env.mjs";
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
  const { schema: _schema, ...query } = block.props.query;
  const { effectiveFromTimestamp } = clampToDataAccessDays({
    plan,
    fromTimestamp: query.fromTimestamp,
  });
  if (
    effectiveFromTimestamp &&
    effectiveFromTimestamp >= new Date(query.toTimestamp)
  ) {
    return [];
  }

  const effectiveQuery = {
    ...query,
    fromTimestamp: effectiveFromTimestamp?.toISOString() ?? query.fromTimestamp,
    config: {
      ...query.config,
      row_limit: Math.min(query.config?.row_limit ?? 100, 1000),
    },
  };
  const validation = validateQuery(effectiveQuery, "v2");
  if (!validation.valid) {
    throw new TRPCError({ code: "BAD_REQUEST", message: validation.reason });
  }
  return executeQuery(projectId, effectiveQuery, "v2", true, queryOptions);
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
