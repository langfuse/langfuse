import { resourceCall, type ResourceCall, type ResourceId } from "./resources";
import { type FilterState } from "@langfuse/shared";
import { type QueryType } from "@langfuse/shared/query";
import {
  VIEW_LIMITS,
  type FilterTemplate,
  type ViewRequest,
} from "@/src/features/views/definition/schema";
import {
  tableFromRows,
  toCell,
  type Cell,
  type DataTable,
} from "@/src/features/views/data/table";
import {
  resolveTemplate,
  templateReady,
  type PageParams,
} from "@/src/features/views/data/template";

export type RequestContext = {
  projectId: string;
  params: PageParams;
  from: Date;
  to: Date;
  filterValues: Record<string, FilterState>;
};

/** The exact procedure and input a request sends, shown verbatim in the editor. */
export type RequestCall =
  | {
      procedure: "resource";
      input: {
        projectId: string;
        resource: ResourceId;
        limit: number;
        call: ResourceCall;
      };
    }
  | {
      procedure: "sample";
      input: {
        projectId: string;
        dataset: Extract<ViewRequest, { kind: "sample" }>["dataset"];
        filters: { column: string; value: string }[];
        connectedFilters: FilterState;
        from: Date;
        to: Date;
      };
    }
  | { procedure: "invalid"; input: { projectId: string }; error: string }
  | {
      procedure: "dashboard.executeQuery";
      input: { projectId: string; version: "v2"; query: QueryType };
    }
  | {
      procedure: "events.all";
      input: {
        projectId: string;
        filter: FilterState;
        searchQuery: null;
        searchType: ["id"];
        orderBy: { column: "startTime"; order: "DESC" };
        page: 1;
        limit: number;
      };
    }
  | {
      procedure: "events.byTraceId";
      input: { projectId: string; traceId: string };
    };

/** Page filters that the metrics views also expose as dimensions. */
const METRIC_FILTER_COLUMNS = new Set([
  "environment",
  "name",
  "type",
  "level",
  "userId",
  "sessionId",
  "traceName",
  "providedModelName",
  "tags",
  "metadata",
]);

export function resolveFilters(
  filters: FilterTemplate[],
  params?: PageParams,
): FilterState {
  const resolveValue = (value: string) =>
    params === undefined ? value : resolveTemplate(value, params);
  return filters.map((filter) => {
    if ("type" in filter) {
      if (filter.type === "string" || filter.type === "stringObject")
        return { ...filter, value: resolveValue(filter.value) };
      if (
        filter.type === "stringOptions" ||
        filter.type === "arrayOptions" ||
        filter.type === "categoryOptions"
      )
        return { ...filter, value: filter.value.map(resolveValue) };
      return filter;
    }
    return filter.column === "metadata"
      ? {
          type: "stringObject" as const,
          column: "metadata",
          key: filter.key,
          operator: "=" as const,
          value: resolveValue(filter.value),
        }
      : {
          type: "stringOptions" as const,
          column: filter.column,
          operator: "any of" as const,
          value: [resolveValue(filter.value)],
        };
  });
}

/** Native numeric, boolean and date values never wait for page parameters. */
export function filterTemplatesReady(
  filters: FilterTemplate[],
  params: PageParams,
): boolean {
  return filters.every((filter) => {
    const value = filter.value;
    if (typeof value === "string") return templateReady(value, params);
    if (Array.isArray(value))
      return value.every((item) => templateReady(item, params));
    return true;
  });
}

/** Null while a template still waits for its page parameter. */
export function buildRequestCall(
  request: ViewRequest,
  context: RequestContext,
): RequestCall | null {
  if (request.kind === "resource") {
    if (!filterTemplatesReady(request.filters ?? [], context.params))
      return null;
    if (
      request.resourceId !== undefined &&
      !templateReady(request.resourceId, context.params)
    )
      return null;
    return {
      procedure: "resource",
      input: {
        projectId: context.projectId,
        resource: request.resource,
        limit: request.limit,
        call: resourceCall(request.resource, {
          projectId: context.projectId,
          resourceId: request.resourceId
            ? resolveTemplate(request.resourceId, context.params)
            : undefined,
          limit: request.limit,
          from: context.from,
          to: context.to,
          filters: [
            ...resolveFilters(request.filters ?? [], context.params),
            ...(request.filterSource
              ? (context.filterValues[request.filterSource] ?? [])
              : []),
          ],
        }),
      },
    };
  }
  if (request.kind === "sample") {
    if (
      !request.filters.every((filter) =>
        templateReady(filter.value, context.params),
      )
    )
      return null;
    return {
      procedure: "sample",
      input: {
        projectId: context.projectId,
        dataset: request.dataset,
        filters: request.filters.map((filter) => ({
          column: filter.column,
          value: resolveTemplate(filter.value, context.params),
        })),
        connectedFilters: request.filterSource
          ? (context.filterValues[request.filterSource] ?? [])
          : [],
        from: context.from,
        to: context.to,
      },
    };
  }
  if (request.kind === "trace") {
    if (!templateReady(request.traceId, context.params)) return null;
    return {
      procedure: "events.byTraceId",
      input: {
        projectId: context.projectId,
        traceId: resolveTemplate(request.traceId, context.params),
      },
    };
  }
  if (!filterTemplatesReady(request.filters, context.params)) return null;
  const filters = resolveFilters(request.filters, context.params);
  const connectedFilters = request.filterSource
    ? (context.filterValues[request.filterSource] ?? [])
    : [];
  if (request.kind === "observations") {
    return {
      procedure: "events.all",
      input: {
        projectId: context.projectId,
        filter: [
          ...filters,
          ...connectedFilters,
          {
            type: "datetime",
            column: "startTime",
            operator: ">=",
            value: context.from,
          },
          {
            type: "datetime",
            column: "startTime",
            operator: "<=",
            value: context.to,
          },
        ],
        searchQuery: null,
        searchType: ["id"],
        orderBy: { column: "startTime", order: "DESC" },
        page: 1,
        limit: request.limit,
      },
    };
  }
  const unsupported = connectedFilters.find(
    (filter) => !METRIC_FILTER_COLUMNS.has(filter.column),
  );
  if (unsupported)
    return {
      procedure: "invalid",
      input: { projectId: context.projectId },
      error: `Metrics query does not support the connected filter “${unsupported.column}”. Use an observation request or choose a supported filter.`,
    };
  return {
    procedure: "dashboard.executeQuery",
    input: {
      projectId: context.projectId,
      version: "v2",
      query: {
        view: request.view,
        dimensions: request.dimensions.map((field) => ({ field })),
        metrics: request.metrics.map(({ measure, aggregation }) => ({
          measure,
          aggregation,
        })),
        filters: [...filters, ...connectedFilters],
        timeDimension: request.timeSeries ? { granularity: "auto" } : null,
        fromTimestamp: context.from.toISOString(),
        toTimestamp: context.to.toISOString(),
        orderBy: null,
      },
    },
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function metricsRowsToTable(
  request: Extract<ViewRequest, { kind: "metrics" }>,
  response: unknown,
): DataTable {
  const list = Array.isArray(response) ? response.filter(isRecord) : [];
  const rows = list.slice(0, VIEW_LIMITS.maxRows).map((row) => {
    const out: Record<string, Cell> = {};
    if (request.timeSeries) out.time = toCell(row.time_dimension);
    for (const dimension of request.dimensions)
      out[dimension] = toCell(row[dimension]);
    for (const metric of request.metrics) {
      const value = toCell(row[`${metric.aggregation}_${metric.measure}`]);
      const numeric = typeof value === "string" ? Number(value) : value;
      // An aggregate over no rows is one row of null, which reads as zero.
      out[metric.as] =
        typeof numeric === "number" && Number.isFinite(numeric) ? numeric : 0;
    }
    return out;
  });
  if (request.timeSeries)
    rows.sort((a, b) => String(a.time).localeCompare(String(b.time)));
  return tableFromRows(rows, {
    ...(request.timeSeries ? { time: "time" as const } : {}),
    ...Object.fromEntries(
      request.metrics.map((metric) => [metric.as, "number" as const]),
    ),
  });
}

const OBSERVATION_COLUMNS = [
  "id",
  "traceId",
  "name",
  "type",
  "level",
  "startTime",
  "latency",
  "totalCost",
  "environment",
  "userId",
  "traceName",
  "providedModelName",
] as const;

export function observationsToTable(response: unknown): DataTable {
  const list =
    isRecord(response) && Array.isArray(response.observations)
      ? response.observations.filter(isRecord)
      : [];
  const rows = list.map((row) =>
    Object.fromEntries(
      OBSERVATION_COLUMNS.map((key) => [key, toCell(row[key])]),
    ),
  );
  return tableFromRows(rows, {
    startTime: "time",
    latency: "number",
    totalCost: "number",
  });
}

const TRACE_COLUMNS = [
  "id",
  "traceId",
  "parentObservationId",
  "name",
  "type",
  "level",
  "startTime",
  "endTime",
  "latency",
  "input",
  "output",
] as const;

export function traceToTable(
  observations: Record<string, unknown>[],
  io: Map<string, { input: unknown; output: unknown }>,
): DataTable {
  const rows = observations.map((row) => {
    const id = String(row.id ?? "");
    const ioRow = io.get(id);
    return Object.fromEntries(
      TRACE_COLUMNS.map((key) => {
        if (key === "input") return [key, toCell(ioRow?.input)];
        if (key === "output") return [key, toCell(ioRow?.output)];
        return [key, toCell(row[key])];
      }),
    );
  });
  return tableFromRows(rows, {
    startTime: "time",
    endTime: "time",
    latency: "number",
  });
}
