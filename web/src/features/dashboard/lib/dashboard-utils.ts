import { type FilterState } from "@langfuse/shared";
import {
  dashboardQuery,
  type DimensionName,
  type QueryType,
  type TypedFilter,
  type TypedQuery,
  type ViewVersion,
} from "@langfuse/shared/query";
import { mapLegacyUiTableFilterToView } from "@/src/features/dashboard/lib/dashboardUiTableToViewMapping";

// traces do not have a startTime or endTime column, so we need to map these to the timestamp column
export const createTracesTimeFilter = (
  filters: FilterState,
  columnName = "timestamp",
) => {
  return filters.map((f) => {
    if (f.column === "startTime" || f.column === "endTime") {
      return {
        ...f,
        column: columnName,
      };
    }
    return f;
  });
};

/** Filter to exclude events with empty trace_name (observations view only). */
const TRACE_NAME_NOT_NULL_FILTER: TypedFilter<"observations", "v2"> = {
  type: "null",
  column: "traceName",
  operator: "is not null",
  value: "",
};

/**
 * The parts of a "traces count" query that do not depend on the version:
 * dimensions both the v1 traces and the v2 observations view have (e.g.
 * `userId`), the time window, ordering and chart settings.
 */
type TraceCountQueryParts = Omit<
  QueryType,
  "view" | "filters" | "metrics" | "dimensions" | "entityDimension"
> & {
  dimensions: {
    field: DimensionName<"traces", "v1"> & DimensionName<"observations", "v2">;
  }[];
};

/**
 * The view, filters and metric of a "traces count" query, without its
 * dimensions or window. `groupedByName` drops, on v2, events without a trace
 * name.
 */
export function traceCountSpec(params: {
  metricsVersion: ViewVersion | undefined;
  globalFilterState: FilterState;
  groupedByName?: boolean;
}) {
  if (params.metricsVersion === "v2") {
    return {
      view: "observations" as const,
      filters: [
        ...mapLegacyUiTableFilterToView(
          "observations",
          params.globalFilterState,
        ),
        ...(params.groupedByName ? [TRACE_NAME_NOT_NULL_FILTER] : []),
      ],
      metrics: [{ measure: "traceId" as const, aggregation: "uniq" as const }],
    };
  }
  return {
    view: "traces" as const,
    filters: mapLegacyUiTableFilterToView("traces", params.globalFilterState),
    metrics: [{ measure: "count" as const, aggregation: "count" as const }],
  };
}

/**
 * Returns a "traces count" query over `query`'s dimensions and window.
 * v1: queries traces view with count/count metric.
 * v2: queries observations view with traceId/uniq metric (uniq(trace_id)).
 * `groupedByName` puts the trace-name dimension first (`name` on v1,
 * `traceName` on v2) and, on v2, drops events without a trace name.
 */
export function traceViewQuery(params: {
  metricsVersion: ViewVersion | undefined;
  globalFilterState: FilterState;
  groupedByName?: boolean;
  query: TraceCountQueryParts;
}): TypedQuery<"observations", "v2"> | TypedQuery<"traces", "v1"> {
  const spec = traceCountSpec(params);
  if (spec.view === "observations") {
    return dashboardQuery("v2", "observations", {
      ...params.query,
      dimensions: [
        ...(params.groupedByName ? [{ field: "traceName" as const }] : []),
        ...params.query.dimensions,
      ],
      filters: spec.filters,
      metrics: spec.metrics,
    });
  }
  return dashboardQuery("v1", "traces", {
    ...params.query,
    dimensions: [
      ...(params.groupedByName ? [{ field: "name" as const }] : []),
      ...params.query.dimensions,
    ],
    filters: spec.filters,
    metrics: spec.metrics,
  });
}
