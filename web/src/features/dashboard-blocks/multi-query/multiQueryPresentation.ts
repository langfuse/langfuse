import { type MultiQueryTab } from "@langfuse/shared/dashboards";
import { categoriesFitPalette } from "@/src/features/widgets/chart-library/prepareCategoryBars";
import { numberTileStatus } from "@/src/features/widgets/chart-library/prepareBigNumber";
import { type Visualization } from "@/src/components/design-system/charts/VisualizationFrame/VisualizationFrame";
import { type MetricFormatterFunction } from "@/src/features/widgets/chart-library/chart-props";
import {
  formatMetric,
  parseMetricUnit,
  toFullMetricString,
} from "@/src/features/widgets/chart-library/utils";
import { isFormulaSeriesId } from "./multiQueryFormulas";
import { type MultiQuerySeries, type MultiQueryValue } from "./multiQueryModel";

/**
 * A top list has one colour, and so has a bar chart past the palette, so a
 * per-series swatch would name the wrong bar. Time-series charts keep a swatch
 * per series.
 */
export function multiQuerySeriesLegend(
  chartType: MultiQueryTab["display"]["chartType"],
  seriesCount: number,
) {
  if (chartType === "HORIZONTAL_BAR") return false;
  if (chartType === "VERTICAL_BAR") return categoriesFitPalette(seriesCount);
  return true;
}

/** Counts and dimensionless numbers share an axis without changing formula units. */
export const chartUnitGroup = (unit: string | undefined) =>
  unit === undefined || unit === "integer" || unit === "number"
    ? "number"
    : unit;

/** Two decimals at most. A value that would read as 0 keeps two significant digits. */
function roundFormulaValue(value: number) {
  const rounded = Math.round(value * 100) / 100 + 0;
  return rounded === 0 && value !== 0 ? Number(value.toPrecision(2)) : rounded;
}

export const multiQueryFormatter =
  (unit: string | undefined, formula = false): MetricFormatterFunction =>
  (value, options) => {
    const metricUnit = parseMetricUnit(unit);
    // A formula's number or percentage shows two decimals at most. Dollars and durations keep their unit's precision.
    const shown = formula && !metricUnit ? roundFormulaValue(value) : value;
    const formatted = formatMetric(shown, { ...options, unit: metricUnit });
    return unit === "percent"
      ? { ...formatted, suffix: (formatted.suffix ?? "") + "%" }
      : formatted;
  };
/** Prefix, number and unit as one string, so a big number draws them at one size. */
const multiQueryNumberFormatter = (
  unit: string | undefined,
  formula: boolean,
): MetricFormatterFunction => {
  const format = multiQueryFormatter(unit, formula);
  return (value, options) => ({
    main: toFullMetricString(format(value, options)),
  });
};
const formatMultiQueryValue = (
  value: number | null,
  unit: string | undefined,
) =>
  value === null
    ? "—"
    : toFullMetricString(multiQueryFormatter(unit)(value, { style: "full" }));

const barRowSelectable = (row: MultiQueryValue) =>
  !isFormulaSeriesId(row.seriesId) &&
  (row.time !== null || Object.keys(row.dimensions).length > 0);

export function prepareMultiQueryUnitVisualization(
  config: MultiQueryTab,
  series: MultiQuerySeries[],
  rows: MultiQueryValue[],
  prepared: { visualization: Visualization; confirmation?: Visualization },
  onBarSelect?: (row: MultiQueryValue) => void,
  barCanSelect?: (row: MultiQueryValue) => boolean,
): Visualization {
  const unit = series[0]?.unit;
  if (config.display.chartType === "NUMBER") {
    const value = rows[0]?.value;
    if (value === null || value === undefined)
      return { type: "empty", message: "No measured value" };
    const status = numberTileStatus(value, config.display.thresholds);
    return {
      type: "number",
      value,
      valueFormatter: multiQueryNumberFormatter(
        unit,
        isFormulaSeriesId(rows[0]?.seriesId ?? ""),
      ),
      ...(status ? { tone: status.color, statusLabel: status.label } : {}),
    };
  }
  if (
    series.length > 0 &&
    rows.length > 0 &&
    series.every((item) => item.aggregation === "count") &&
    rows.every((item) => item.value === 0)
  ) {
    return {
      type: "empty",
      message: "0 matching records",
      description: "Try a wider time range or change the filters.",
    };
  }
  if (prepared.confirmation) return prepared.confirmation;
  if (config.display.chartType === "HISTOGRAM")
    return {
      type: "histogram",
      data: rows.map((row) => ({
        label: row.bin ?? "Unknown bin",
        value: row.value,
      })),
      valueFormatter: (value) => formatMultiQueryValue(value, "integer"),
      color: series[0]?.fillColor,
    };
  const content = prepared.visualization;
  const byId = new Map(series.map((series) => [series.id, series]));
  if (content.type === "line" || content.type === "area")
    return {
      ...content,
      legend: { visibility: "hidden" },
      series: content.series.map((item) => {
        const original = byId.get(item.id);
        return original
          ? {
              ...item,
              color: original.color,
              fillColor: original.fillColor,
            }
          : item;
      }),
    };
  if (content.type === "stacked-bar") {
    const colored = {
      ...content,
      legend: { visibility: "hidden" as const },
      series: content.series.map((item) => {
        const original = byId.get(item.id);
        return original
          ? {
              ...item,
              color: original.fillColor,
              fillColor: original.fillColor,
            }
          : item;
      }),
    };
    const rowOpens = (row: MultiQueryValue) =>
      barRowSelectable(row) && (barCanSelect?.(row) ?? true);
    if (!onBarSelect || !rows.some(rowOpens)) return colored;
    return {
      ...colored,
      onSelect: ({ key, seriesId }: { key: string; seriesId: string }) => {
        const row = rows.find(
          (item) => item.seriesId === seriesId && (item.time ?? "") === key,
        );
        if (row && rowOpens(row)) onBarSelect(row);
      },
      canSelect: ({ key, seriesId }: { key: string; seriesId: string }) => {
        const row = rows.find(
          (item) => item.seriesId === seriesId && (item.time ?? "") === key,
        );
        return Boolean(row && rowOpens(row));
      },
    };
  }
  const seriesOrder = new Map(
    series.map((series, index) => [series.id, index]),
  );
  const ordered = [...rows];
  if (
    content.type === "horizontal-bar" &&
    !rows.some(
      (row) =>
        (config.queries.find((query) => query.id === row.queryId)?.orderBy
          ?.length ?? 0) > 0,
    )
  )
    ordered.sort((a, b) => {
      if (a.value === null && b.value !== null) return 1;
      if (b.value === null && a.value !== null) return -1;
      return (
        (b.value ?? 0) - (a.value ?? 0) ||
        (seriesOrder.get(a.seriesId) ?? 0) - (seriesOrder.get(b.seriesId) ?? 0)
      );
    });
  if (content.type === "bar" || content.type === "horizontal-bar") {
    // A top list ranks its bars by one measure, so they share the chart
    // colour. A bar chart does too once a palette slot would repeat. The label
    // carries the identity.
    const identifyByColor =
      content.type === "bar" && categoriesFitPalette(ordered.length);
    return {
      ...content,
      data: ordered.map((row) => ({
        label: byId.get(row.seriesId)?.label ?? row.queryLabel,
        value: row.value,
        ...(identifyByColor
          ? { color: byId.get(row.seriesId)?.fillColor }
          : {}),
      })),
      ...(content.type === "bar" ? { legend: undefined } : {}),
      ...(onBarSelect &&
      ordered.some(
        (row) => barRowSelectable(row) && (barCanSelect?.(row) ?? true),
      )
        ? {
            onSelect: (index: number) => {
              const row = ordered[index];
              if (row && barRowSelectable(row) && (barCanSelect?.(row) ?? true))
                onBarSelect(row);
            },
            canSelect: (index: number) => {
              const row = ordered[index];
              return Boolean(
                row && barRowSelectable(row) && (barCanSelect?.(row) ?? true),
              );
            },
          }
        : {}),
    };
  }
  if (content.type === "pie" && content.variant !== "loading")
    return {
      ...content,
      data: ordered
        .sort(
          (a, b) =>
            (seriesOrder.get(a.seriesId) ?? 0) -
            (seriesOrder.get(b.seriesId) ?? 0),
        )
        .flatMap((row) =>
          row.value !== null && row.value >= 0
            ? [
                {
                  label: byId.get(row.seriesId)?.label ?? row.queryLabel,
                  value: row.value,
                  color: byId.get(row.seriesId)?.fillColor,
                },
              ]
            : [],
        ),
    };
  return content;
}
