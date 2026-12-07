import { validateQuery } from "@langfuse/shared/query";
import { executeQuery } from "@langfuse/shared/query/server";
import {
  getObservationsForTrace,
  getObservationsV2FromEventsTableForPublicApi,
  getTraceByIdFromTracesTable,
  getTracesBySessionId,
} from "@langfuse/shared/src/server";
import { TRPCError } from "@trpc/server";
import { env } from "@/src/env.mjs";
import {
  type AccessAuditRecorder,
  observationRefs,
  ref as auditRef,
} from "@/src/features/audit-logs/server/auditedQuery";
import { clampToDataAccessDays } from "@/src/features/entitlements/server/hasEntitlementLimit";
import { type ResolvedReadPath } from "@/src/features/events/hooks/useReadPath";
import { type NotebookBlock } from "../../schema";

type AccessPlan = Parameters<typeof clampToDataAccessDays>[0]["plan"];
type TableProps = Extract<NotebookBlock, { schema: "table@1" }>["props"];
type LiveTableProps = Extract<TableProps, { source: unknown }>;

const queryOptions = { clickhouseSettings: { max_execution_time: 25 } };
const MAX_EMBED_ROWS = 50;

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

export async function queryNotebookEmbed({
  projectId,
  target,
  readPath,
  plan,
  audit,
}: {
  projectId: string;
  target: Extract<NotebookBlock, { schema: "embed@1" }>["props"]["target"];
  readPath: ResolvedReadPath;
  plan: AccessPlan;
  audit: AccessAuditRecorder;
}) {
  audit.refs([auditRef(target.kind, target.id)]);
  const { accessFloor } = clampToDataAccessDays({ plan });
  if (readPath === "v4" && env.LANGFUSE_MIGRATION_V4_WRITE_MODE !== "legacy") {
    return queryEventsEmbed(projectId, target, accessFloor, audit);
  }
  if (env.LANGFUSE_MIGRATION_V4_WRITE_MODE === "events_only") {
    audit.count(0);
    return [];
  }
  if (target.kind === "session") {
    return queryLegacySessionEmbed(projectId, target.id, accessFloor, audit);
  }
  return queryLegacyTraceEmbed(projectId, target.id, accessFloor, audit);
}

async function queryEventsEmbed(
  projectId: string,
  target: Extract<NotebookBlock, { schema: "embed@1" }>["props"]["target"],
  accessFloor: Date | undefined,
  audit: AccessAuditRecorder,
) {
  const rows = await getObservationsV2FromEventsTableForPublicApi(
    {
      projectId,
      ...(target.kind === "trace"
        ? { traceId: target.id }
        : { sessionId: target.id }),
      page: 0,
      limit: MAX_EMBED_ROWS,
      fromStartTime: accessFloor?.toISOString(),
      fields: ["core", "basic", "io"],
    },
    queryOptions,
  );
  const returned = rows.slice(0, MAX_EMBED_ROWS);
  audit.refs(observationRefs(returned));
  audit.count(returned.length);
  return returned.map((row) => ({
    id: row.id,
    traceId: row.traceId,
    name: row.name,
    timestamp: row.startTime,
    input: row.input,
    output: row.output,
  }));
}

async function queryLegacySessionEmbed(
  projectId: string,
  sessionId: string,
  accessFloor: Date | undefined,
  audit: AccessAuditRecorder,
) {
  const traces = await getTracesBySessionId(
    projectId,
    [sessionId],
    accessFloor,
    MAX_EMBED_ROWS,
  );
  audit.refs(traces.map(({ id }) => auditRef("trace", id)));
  audit.count(traces.length);
  return traces.map((trace) => ({
    id: trace.id,
    traceId: trace.id,
    name: trace.name,
    timestamp: trace.timestamp,
    input: trace.input,
    output: trace.output,
  }));
}

async function queryLegacyTraceEmbed(
  projectId: string,
  traceId: string,
  accessFloor: Date | undefined,
  audit: AccessAuditRecorder,
) {
  const trace = await getTraceByIdFromTracesTable({
    projectId,
    traceId,
    fromTimestamp: accessFloor,
  });
  if (!trace || (accessFloor && trace.timestamp < accessFloor)) {
    audit.count(0);
    return [];
  }
  const observations = await getObservationsForTrace({
    projectId,
    traceId: trace.id,
    timestamp: trace.timestamp,
    includeIO: true,
    fromTimestamp: accessFloor,
    limit: MAX_EMBED_ROWS - 1,
  });
  audit.refs(observationRefs(observations));
  audit.count(1 + observations.length);
  return [
    {
      id: trace.id,
      traceId: trace.id,
      name: trace.name,
      timestamp: trace.timestamp,
      input: trace.input,
      output: trace.output,
    },
    ...observations.map((row) => ({
      id: row.id,
      traceId: trace.id,
      name: row.name,
      timestamp: row.startTime,
      input: row.input,
      output: row.output,
    })),
  ];
}
