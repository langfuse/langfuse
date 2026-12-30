import { type MultiQueryTab } from "@langfuse/shared/dashboards";
import { type Visualization } from "@/src/components/design-system/charts/VisualizationFrame/VisualizationFrame";
import { toFullMetricString } from "@/src/features/widgets/chart-library/utils";
import {
  multiQueryDimensionLabel,
  readableMultiQueryField,
  type MultiQueryValue,
} from "./multiQueryModel";
import { isFormulaSeriesId } from "./multiQueryFormulas";
import { multiQueryFormatter } from "./multiQueryPresentation";

type DataTableProps = Omit<Extract<Visualization, { type: "table" }>, "type">;

/** One header for a breakdown column. The same field can have a different name in each data source. */
function breakdownColumnLabel(
  field: string,
  queries: MultiQueryTab["queries"],
) {
  const labels = new Set(
    queries
      .filter((query) => query.dimensions.some((d) => d.field === field))
      .map((query) => multiQueryDimensionLabel(query.view, field)),
  );
  const [label] = labels;
  return label && labels.size === 1 ? label : readableMultiQueryField(field);
}

/**
 * Independent metrics can share a table row only when their breakdown fields match.
 * Pass `completeRowLimit` once every query has finished, so missing counts read as 0.
 */
export function groupedMetricTable(
  values: MultiQueryValue[],
  queries: MultiQueryTab["queries"],
  hideUnattributedRows = false,
  completeRowLimit?: number,
): DataTableProps | undefined {
  const first = values[0];
  if (!first) return;
  const dimensions = Object.keys(first.dimensions);
  if (dimensions.length === 0) return;
  const metricColumns = new Map<string, DataTableProps["columns"][number]>();
  const returnedCounts = new Map<string, number>();
  const rows = new Map<
    string,
    Map<string, DataTableProps["rows"][number]["cells"][number]>
  >();
  const multipleSources = values.some(
    (value) => value.queryId !== first.queryId,
  );
  for (const item of values) {
    if (
      item.bin ||
      item.time ||
      Object.keys(item.dimensions).length !== dimensions.length ||
      !dimensions.every((field) => Object.hasOwn(item.dimensions, field))
    )
      return;
    const columnId = item.queryId + "." + item.metricId;
    returnedCounts.set(columnId, (returnedCounts.get(columnId) ?? 0) + 1);
    if (!metricColumns.has(columnId)) {
      const label =
        multipleSources && item.metricLabel !== item.queryLabel
          ? item.queryLabel + " · " + item.metricLabel
          : item.metricLabel;
      metricColumns.set(columnId, { id: columnId, label, align: "right" });
    }
    const group = dimensions.map((field) => item.dimensions[field] ?? null);
    if (hideUnattributedRows && group.includes(null)) continue;
    const key = JSON.stringify(group);
    let cells = rows.get(key);
    if (!cells) {
      cells = new Map(
        dimensions.map((field, i) => [
          field,
          { columnId: field, value: group[i] ?? "Unknown" },
        ]),
      );
      rows.set(key, cells);
    }
    // A finer-grained source must stay in the detailed table, where both values survive.
    if (cells.has(columnId)) return;
    cells.set(columnId, {
      columnId,
      value:
        item.value === null
          ? "—"
          : toFullMetricString(
              multiQueryFormatter(item.unit, isFormulaSeriesId(item.seriesId))(
                item.value,
                { style: "full" },
              ),
            ),
    });
  }
  const emptyCounts = new Set<string>();
  for (const query of completeRowLimit === undefined ? [] : queries) {
    if (
      query.hidden ||
      query.dimensions.length !== dimensions.length ||
      !query.dimensions.every(({ field }) => dimensions.includes(field))
    )
      continue;
    for (const metric of query.metrics) {
      if (
        metric.hidden ||
        metric.measure !== "count" ||
        !["count", "sum"].includes(metric.aggregation)
      )
        continue;
      const columnId = query.id + "." + metric.id;
      if (!metricColumns.has(columnId))
        metricColumns.set(columnId, {
          id: columnId,
          label: metric.label ?? query.label,
          align: "right",
        });
      // A bounded result may omit a group with a nonzero count.
      if ((returnedCounts.get(columnId) ?? 0) < completeRowLimit!)
        emptyCounts.add(columnId);
    }
  }
  const columns = [
    ...dimensions.map((field) => ({
      id: field,
      label: breakdownColumnLabel(field, queries),
    })),
    ...metricColumns.values(),
  ];
  return {
    columns,
    rows: [...rows].map(([id, cells]) => ({
      id,
      cells: columns.map(
        ({ id: columnId }) =>
          cells.get(columnId) ?? {
            columnId,
            value: emptyCounts.has(columnId) ? 0 : "—",
          },
      ),
    })),
  };
}
