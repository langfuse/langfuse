import { eventsTableCols, type FilterState } from "@langfuse/shared";
import { type views } from "@langfuse/shared/query";
import { type z } from "zod";
import { buildTableFilterHref } from "@/src/features/dashboard/lib/buildTableFilterHref";
import {
  classifyViewFiltersForTable,
  type TableVersion,
} from "@/src/features/dashboard/lib/viewFilterToTableFilter";
import { mapLegacyUiTableFilterToView } from "@/src/features/dashboard/lib/dashboardUiTableToViewMapping";
import { parseChartTimestamp } from "@/src/features/widgets/chart-library/prepareTimeAxis";

type ViewName = z.infer<typeof views>;
type EventsColumn = (typeof eventsTableCols)[number];

export interface BarObservationsHrefInput {
  projectId: string;
  view: ViewName;
  /**
   * Widget filters plus the dashboard's active filters, in view space or the
   * ui-table names `buildTableFilterHref` already accepts.
   */
  filters: FilterState;
  /** Dashboard window. A time-bucket click replaces it with that bucket. */
  dateRange: { from: Date; to: Date } | undefined;
  /** v3 tables are left alone: bar links exist only on the v4 events table. */
  tableVersion: TableVersion;
  /** Breakdown field → value. `null` is the chart's empty bucket. */
  dimensions: Record<string, string | null>;
  /** Bucket start, when the bar is a time bucket. */
  time?: string | null;
  /** Other bucket starts on the same chart, used to measure the clicked one. */
  bucketTimes?: readonly string[];
}

/**
 * Observations (or traces, for a traces/scores widget) link for one clicked
 * bar: the widget's filters, the dashboard window, and the bar's own breakdown.
 * Returns null when that bar cannot be expressed on the v4 table, so the chart
 * keeps its copy-label click instead of opening a wider set of rows.
 */
export function buildBarObservationsHref(
  input: BarObservationsHrefInput,
): string | null {
  if (input.tableVersion !== "v4" || input.view === "billable-units")
    return null;

  const dimensionFilters = Object.entries(input.dimensions).flatMap(
    ([field, value]) => {
      const filter = filterForDimension(input.view, field, value);
      return filter ? [filter] : [];
    },
  );
  const dimensionCount = Object.keys(input.dimensions).length;
  const bucket = input.time
    ? barBucketRange(input.time, input.bucketTimes ?? [], input.dateRange)
    : undefined;
  // A categorical bar with no expressible breakdown would open a superset.
  if (dimensionCount > 0 && dimensionFilters.length === 0 && !bucket)
    return null;
  // A time bar we can neither bound nor describe has nothing to add.
  if (input.time && !bucket && dimensionFilters.length === 0) return null;
  if (dimensionCount === 0 && !bucket) return null;

  const viewFilters = mapLegacyUiTableFilterToView(input.view, input.filters);
  const replaced = new Set(dimensionFilters.map((filter) => filter.column));
  const { href } = buildTableFilterHref(
    input.projectId,
    input.view,
    [
      ...viewFilters.filter((filter) => !replaced.has(filter.column)),
      ...dimensionFilters,
    ],
    bucket ?? input.dateRange,
    "v4",
  );
  return href;
}

/** `[from, to)` of the clicked bucket, clamped to the dashboard window. */
function barBucketRange(
  time: string,
  bucketTimes: readonly string[],
  dashboard: { from: Date; to: Date } | undefined,
): { from: Date; to: Date } | null {
  const start = parseChartTimestamp(time);
  if (!start) return null;
  // A breakdown emits one point per series at the same instant. The next
  // distinct start is the bucket end; a repeated timestamp is not a new bucket.
  const seen = new Set<number>();
  const starts: Date[] = [];
  for (const value of bucketTimes) {
    const parsed = parseChartTimestamp(value);
    if (!parsed || seen.has(parsed.getTime())) continue;
    seen.add(parsed.getTime());
    starts.push(parsed);
  }
  starts.sort((a, b) => a.getTime() - b.getTime());
  const index = starts.findIndex(
    (value) => value.getTime() === start.getTime(),
  );
  const next = index >= 0 ? starts[index + 1] : undefined;
  const previous = index > 0 ? starts[index - 1] : undefined;
  let end = next;
  if (!end && previous) {
    const step = start.getTime() - previous.getTime();
    if (step > 0) end = new Date(start.getTime() + step);
  }
  if (!end || end.getTime() <= start.getTime()) return dashboard ?? null;
  if (!dashboard) return { from: start, to: end };
  const from = new Date(Math.max(start.getTime(), dashboard.from.getTime()));
  const to = new Date(Math.min(end.getTime(), dashboard.to.getTime()));
  if (!(from < to)) return { from: start, to: end };
  return { from, to };
}

/** True when a breakdown field can become a v4 table filter. */
export function barBreakdownLinks(view: ViewName, field: string): boolean {
  const column = columnForDimension(view, field);
  if (!column) return false;
  return filterForColumn(field, column, sampleBreakdown(column)) !== null;
}

function sampleBreakdown(column: EventsColumn): string {
  if (column.type === "boolean") return "true";
  if (column.type === "number") return "0";
  if (column.type === "arrayOptions") return '["a"]';
  return "a";
}

function filterForDimension(
  view: ViewName,
  field: string,
  value: string | null,
): FilterState[number] | null {
  const column = columnForDimension(view, field);
  if (!column) return null;
  return filterForColumn(field, column, value);
}

function columnForDimension(
  view: ViewName,
  field: string,
): EventsColumn | undefined {
  const { applicable, notApplicable } = classifyViewFiltersForTable(
    view,
    [{ column: field, type: "string", operator: "=", value: "x" }],
    "v4",
  );
  if (notApplicable.has(field) || applicable.length === 0) return undefined;
  return eventsTableCols.find((item) => item.id === applicable[0]?.column);
}

function filterForColumn(
  field: string,
  column: EventsColumn,
  value: string | null,
): FilterState[number] | null {
  if (value === null) {
    if (!column.nullable) return null;
    return { column: field, type: "null", operator: "is null", value: "" };
  }
  switch (column.type) {
    case "string":
      return { column: field, type: "string", operator: "=", value };
    case "stringOptions":
      return {
        column: field,
        type: "stringOptions",
        operator: "any of",
        value: [value],
      };
    case "number": {
      const numeric = Number(value);
      if (!Number.isFinite(numeric)) return null;
      return { column: field, type: "number", operator: "=", value: numeric };
    }
    case "boolean":
      if (value !== "true" && value !== "false") return null;
      return {
        column: field,
        type: "boolean",
        operator: "=",
        value: value === "true",
      };
    case "arrayOptions": {
      const combination = parseStringArray(value);
      const items = combination ?? [value];
      if (items.length === 0 || items.some((item) => item.length === 0))
        return null;
      return {
        column: field,
        type: "arrayOptions",
        operator: combination ? "all of" : "any of",
        value: items,
      };
    }
    default:
      return null;
  }
}

/** A grouped array rendered as JSON, e.g. a tag combination. */
function parseStringArray(value: string): string[] | null {
  if (!value.startsWith("[")) return null;
  try {
    const parsed: unknown = JSON.parse(value);
    if (
      Array.isArray(parsed) &&
      parsed.every((item) => typeof item === "string")
    )
      return parsed;
  } catch {
    return null;
  }
  return null;
}
