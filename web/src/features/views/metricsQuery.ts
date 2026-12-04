import { type QueryType } from "@langfuse/shared/query";
import { PATCH_LIMITS } from "@/src/features/views/patch/limits";
import type { QueryRequest } from "@/src/features/views/patch/queryRequest";
import type { Signal } from "@/src/features/views/patch/signals";

type MetricsRequest = Extract<QueryRequest, { op: "metrics" }>;

function metricColumn(request: MetricsRequest) {
  return `${request.aggregation}_${request.measure}`;
}

export function metricsToQuery(
  request: MetricsRequest,
  now = new Date(),
): QueryType {
  const to = now;
  const from = new Date(to.getTime() - request.rangeDays * 24 * 60 * 60 * 1000);
  const filters: QueryType["filters"] = [];
  if (request.metadataKey && request.filterValue) {
    filters.push({
      type: "stringObject",
      column: "metadata",
      key: request.metadataKey,
      operator: "=",
      value: request.filterValue,
    });
  }
  if (request.column && request.columnValue) {
    filters.push({
      type: "stringOptions",
      column: request.column,
      operator: "any of",
      value: [request.columnValue],
    });
  }
  return {
    view: "observations",
    dimensions: request.dimension ? [{ field: request.dimension }] : [],
    metrics: [{ measure: request.measure, aggregation: request.aggregation }],
    filters,
    timeDimension: request.timeSeries
      ? { granularity: request.granularity }
      : null,
    fromTimestamp: from.toISOString(),
    toTimestamp: to.toISOString(),
    orderBy: null,
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function cellString(value: unknown) {
  if (typeof value === "string") return value;
  if (typeof value === "number" || typeof value === "boolean")
    return String(value);
  if (value instanceof Date) return value.toISOString();
  return "";
}

function cellNumber(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim() !== "") {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

export function rowsToSignal(request: MetricsRequest, rows: unknown): Signal {
  const list = Array.isArray(rows) ? rows : [];
  const column = metricColumn(request);
  if (request.timeSeries) {
    const points = list.flatMap((row) => {
      if (!isRecord(row)) return [];
      const t = cellString(row.time_dimension);
      const v = cellNumber(row[column]);
      if (!t || v === null) return [];
      return [{ t, v }];
    });
    points.sort((left, right) => {
      if (left.t < right.t) return -1;
      if (left.t > right.t) return 1;
      return 0;
    });
    return { t: "series", points };
  }
  if (request.dimension) {
    const dimension = request.dimension;
    const tableRows = list.flatMap((row) => {
      if (!isRecord(row)) return [];
      return [
        {
          [dimension]: cellString(row[dimension]),
          value: cellNumber(row[column]),
        },
      ];
    });
    tableRows.sort(
      (left, right) => Number(right.value ?? 0) - Number(left.value ?? 0),
    );
    return {
      t: "table",
      columns: [dimension, "value"],
      rows: tableRows.slice(0, PATCH_LIMITS.maxList),
    };
  }
  const first = list.find(isRecord);
  // An aggregate over no rows is one row of null. That is zero, so a sum
  // across two metadata keys keeps the key that actually matched.
  return { t: "number", v: (first ? cellNumber(first[column]) : 0) ?? 0 };
}

export function metadataToSignal(rows: Array<{ value: string }>): Signal {
  const values: string[] = [];
  const seen = new Set<string>();
  for (const row of rows) {
    if (
      !row.value ||
      seen.has(row.value) ||
      values.length >= PATCH_LIMITS.maxList
    ) {
      continue;
    }
    seen.add(row.value);
    values.push(row.value);
  }
  return { t: "list", v: values };
}
