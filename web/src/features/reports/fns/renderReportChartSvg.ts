import { scaleBand, scaleLinear, scalePoint } from "d3-scale";
import {
  arc as d3Arc,
  area as d3Area,
  line as d3Line,
  pie as d3Pie,
} from "d3-shape";
import { type MultiQueryTab } from "@langfuse/shared/dashboards";
import {
  type MultiQuerySeries,
  type MultiQueryValue,
} from "@/src/features/dashboard-blocks/multi-query/multiQueryModel";
import {
  type applyMultiQueryFormulas,
  isFormulaSeriesId,
} from "@/src/features/dashboard-blocks/multi-query/multiQueryFormulas";
import {
  chartUnitGroup,
  multiQueryFormatter,
} from "@/src/features/dashboard-blocks/multi-query/multiQueryPresentation";
import { toFullMetricString } from "@/src/features/widgets/chart-library/utils";

type ChartType = MultiQueryTab["display"]["chartType"];
type MultiQueryChartResult = ReturnType<typeof applyMultiQueryFormulas>;

export type RenderReportChartSvgParams = {
  title: string;
  config: MultiQueryTab;
  timeRange: { fromTimestamp: string; toTimestamp: string };
  result: MultiQueryChartResult;
};

// Matches the light-theme `--chart-1..8` and `--chart-fill-1..8` tokens in globals.css
// so exported SVGs render identically outside the Langfuse web app.
const LINE_COLORS = [
  "hsl(237 60% 61%)",
  "hsl(28 100% 41%)",
  "hsl(171 100% 29%)",
  "hsl(271 48% 55%)",
  "hsl(38 100% 36%)",
  "hsl(213 80% 55%)",
  "hsl(115 63% 34%)",
  "hsl(322 46% 49%)",
] as const;

const FILL_COLORS = [
  "hsl(234 90% 77%)",
  "hsl(25 87% 64%)",
  "hsl(173 100% 37%)",
  "hsl(269 68% 73%)",
  "hsl(40 72% 54%)",
  "hsl(212 100% 72%)",
  "hsl(115 38% 56%)",
  "hsl(325 61% 68%)",
] as const;

const FONT_FAMILY =
  "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif";
const SURFACE_BG = "#ffffff";
const BORDER_COLOR = "#e2e8f0";
const GRID_COLOR = "#e2e8f0";
const TEXT_PRIMARY = "#0f172a";
const TEXT_MUTED = "#64748b";

const CHART_WIDTH = 720;

const MONTHS_UTC = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
] as const;

function escapeXml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function truncateText(value: string, maxChars: number): string {
  if (value.length <= maxChars) return value;
  return `${value.slice(0, Math.max(1, maxChars - 1))}…`;
}

function resolvePaletteColor(
  cssColor: string,
  index: number,
  kind: "line" | "fill",
): string {
  const fillMatch = /^hsl\(var\(--chart-fill-(\d+)\)\)$/.exec(cssColor);
  if (fillMatch) {
    const slot = Number(fillMatch[1]) - 1;
    if (slot >= 0 && slot < FILL_COLORS.length) return FILL_COLORS[slot]!;
  }
  const lineMatch = /^hsl\(var\(--chart-(\d+)\)\)$/.exec(cssColor);
  if (lineMatch) {
    const slot = Number(lineMatch[1]) - 1;
    if (slot >= 0 && slot < LINE_COLORS.length) {
      return kind === "fill" ? FILL_COLORS[slot]! : LINE_COLORS[slot]!;
    }
  }
  const palette = kind === "fill" ? FILL_COLORS : LINE_COLORS;
  return palette[index % palette.length]!;
}

function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

function formatUtcDateTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return `${date.getUTCFullYear()}-${pad2(date.getUTCMonth() + 1)}-${pad2(date.getUTCDate())} ${pad2(date.getUTCHours())}:${pad2(date.getUTCMinutes())} UTC`;
}

function formatTimeRangeSubtitle(timeRange: {
  fromTimestamp: string;
  toTimestamp: string;
}): string {
  const from = new Date(timeRange.fromTimestamp);
  const to = new Date(timeRange.toTimestamp);
  if (Number.isNaN(from.getTime()) || Number.isNaN(to.getTime())) {
    return `${timeRange.fromTimestamp} – ${timeRange.toTimestamp}`;
  }
  const sameDay =
    from.getUTCFullYear() === to.getUTCFullYear() &&
    from.getUTCMonth() === to.getUTCMonth() &&
    from.getUTCDate() === to.getUTCDate();
  if (sameDay) {
    return `${from.getUTCFullYear()}-${pad2(from.getUTCMonth() + 1)}-${pad2(from.getUTCDate())} ${pad2(from.getUTCHours())}:${pad2(from.getUTCMinutes())}–${pad2(to.getUTCHours())}:${pad2(to.getUTCMinutes())} UTC`;
  }
  return `${formatUtcDateTime(timeRange.fromTimestamp)} – ${formatUtcDateTime(timeRange.toTimestamp)}`;
}

function formatBucketTick(iso: string, spanMs: number): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return truncateText(iso, 16);
  const month = MONTHS_UTC[date.getUTCMonth()] ?? "";
  const day = date.getUTCDate();
  const hh = pad2(date.getUTCHours());
  const mm = pad2(date.getUTCMinutes());
  if (spanMs <= 36 * 3_600_000) {
    return `${hh}:${mm}`;
  }
  if (spanMs <= 14 * 24 * 3_600_000) {
    return `${month} ${day} ${hh}:${mm}`;
  }
  return `${month} ${day}`;
}

function pickTickIndices(count: number, maxTicks: number): Set<number> {
  const indices = new Set<number>();
  if (count <= 0) return indices;
  if (count <= maxTicks) {
    for (let i = 0; i < count; i += 1) indices.add(i);
    return indices;
  }
  const step = (count - 1) / (maxTicks - 1);
  for (let i = 0; i < maxTicks; i += 1) {
    indices.add(Math.round(i * step));
  }
  return indices;
}

function formatMetricCompact(
  value: number,
  unit: string | undefined,
  formulaOnly: boolean,
): string {
  return toFullMetricString(
    multiQueryFormatter(unit, formulaOnly)(value, { style: "compact" }),
  );
}

function formatMetricFull(
  value: number,
  unit: string | undefined,
  formulaOnly: boolean,
): string {
  return toFullMetricString(
    multiQueryFormatter(unit, formulaOnly)(value, { style: "full" }),
  );
}

function wrapSvgFrame({
  width,
  height,
  title,
  subtitle,
  body,
}: {
  width: number;
  height: number;
  title: string;
  subtitle: string;
  body: string;
}): string {
  const safeTitle = escapeXml(truncateText(title || "Chart", 86));
  const safeSubtitle = escapeXml(subtitle);
  return [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" role="img" aria-label="${safeTitle}">`,
    `<title>${safeTitle}</title>`,
    `<rect x="0.5" y="0.5" width="${width - 1}" height="${height - 1}" rx="8" fill="${SURFACE_BG}" stroke="${BORDER_COLOR}"/>`,
    `<text x="20" y="30" font-family="${FONT_FAMILY}" font-size="14" font-weight="600" fill="${TEXT_PRIMARY}">${safeTitle}</text>`,
    `<text x="20" y="48" font-family="${FONT_FAMILY}" font-size="11" fill="${TEXT_MUTED}">${safeSubtitle}</text>`,
    body,
    "</svg>",
  ].join("\n");
}

function renderLegend({
  entries,
  startY,
  leftX,
  maxWidth,
}: {
  entries: { label: string; color: string }[];
  startY: number;
  leftX: number;
  maxWidth: number;
}): { markup: string; height: number } {
  if (entries.length === 0) return { markup: "", height: 0 };
  const items: string[] = [];
  const rowHeight = 20;
  let cursorX = leftX;
  let cursorY = startY;
  let rows = 1;

  for (const entry of entries) {
    const label = truncateText(entry.label, 34);
    const estimatedWidth = 18 + label.length * 6.5 + 16;
    if (cursorX > leftX && cursorX + estimatedWidth > leftX + maxWidth) {
      cursorX = leftX;
      cursorY += rowHeight;
      rows += 1;
    }
    items.push(
      `<rect x="${cursorX}" y="${cursorY - 9}" width="10" height="10" rx="2" fill="${escapeXml(entry.color)}"/>`,
      `<text x="${cursorX + 15}" y="${cursorY}" font-family="${FONT_FAMILY}" font-size="11" fill="${TEXT_PRIMARY}">${escapeXml(label)}</text>`,
    );
    cursorX += estimatedWidth;
  }

  return {
    markup: items.join("\n"),
    height: rows * rowHeight + 8,
  };
}

type ChartRenderContext = {
  title: string;
  subtitle: string;
  config: MultiQueryTab;
  series: MultiQuerySeries[];
  values: MultiQueryValue[];
  bucketTimes: string[];
  unit: string | undefined;
  formulaOnly: boolean;
};

function renderNumberChart(ctx: ChartRenderContext): string | null {
  if (ctx.series.length !== 1 || ctx.values.length !== 1) return null;
  const point = ctx.values[0];
  if (!point || point.value === null) return null;
  const formatted = formatMetricFull(
    point.value,
    ctx.unit,
    isFormulaSeriesId(point.seriesId),
  );
  const seriesLabel = ctx.series[0]?.label;
  const height = 160;
  const body = [
    `<text x="20" y="108" font-family="${FONT_FAMILY}" font-size="38" font-weight="700" fill="${TEXT_PRIMARY}">${escapeXml(formatted)}</text>`,
    seriesLabel && seriesLabel !== ctx.title
      ? `<text x="20" y="134" font-family="${FONT_FAMILY}" font-size="12" fill="${TEXT_MUTED}">${escapeXml(truncateText(seriesLabel, 88))}</text>`
      : "",
  ]
    .filter(Boolean)
    .join("\n");
  return wrapSvgFrame({
    width: CHART_WIDTH,
    height,
    title: ctx.title,
    subtitle: ctx.subtitle,
    body,
  });
}

function buildTimeSeriesMatrix(
  series: MultiQuerySeries[],
  values: MultiQueryValue[],
  bucketTimes: string[],
): { times: string[]; bySeries: Map<string, Map<string, number | null>> } {
  const times =
    bucketTimes.length > 0
      ? [...bucketTimes]
      : [
          ...new Set(
            values.map((v) => v.time).filter((t): t is string => Boolean(t)),
          ),
        ].sort();
  const bySeries = new Map<string, Map<string, number | null>>();
  for (const s of series) bySeries.set(s.id, new Map());
  for (const row of values) {
    if (!row.time) continue;
    const map = bySeries.get(row.seriesId);
    if (map) map.set(row.time, row.value);
  }
  return { times, bySeries };
}

function computeYMax(minVal: number, maxVal: number): number {
  if (maxVal !== minVal) return maxVal;
  return maxVal === 0 ? 1 : maxVal * 1.1;
}

function renderLineOrAreaChart(
  ctx: ChartRenderContext,
  filled: boolean,
): string | null {
  const { times, bySeries } = buildTimeSeriesMatrix(
    ctx.series,
    ctx.values,
    ctx.bucketTimes,
  );
  if (times.length === 0) return null;
  const numericValues = ctx.values
    .map((v) => v.value)
    .filter((v): v is number => v !== null && Number.isFinite(v));
  if (numericValues.length === 0) return null;

  const minVal = Math.min(0, ...numericValues);
  const maxVal = Math.max(0, ...numericValues);
  const yMax = computeYMax(minVal, maxVal);

  const marginLeft = 74;
  const marginRight = 24;
  const plotTop = 68;
  const plotHeight = 220;
  const plotBottom = plotTop + plotHeight;
  const plotWidth = CHART_WIDTH - marginLeft - marginRight;

  const xScale = scalePoint<string>()
    .domain(times)
    .range([marginLeft, marginLeft + plotWidth])
    .padding(times.length === 1 ? 0.5 : 0.05);
  const yScale = scaleLinear()
    .domain([minVal, yMax])
    .nice(5)
    .range([plotBottom, plotTop]);

  const yTicks = yScale.ticks(5);
  const spanMs =
    times.length >= 2
      ? Math.abs(
          new Date(times[times.length - 1]!).getTime() -
            new Date(times[0]!).getTime(),
        )
      : 0;
  const visibleXIndices = pickTickIndices(times.length, 6);

  const parts: string[] = [];

  for (const tick of yTicks) {
    const y = yScale(tick);
    const label = formatMetricCompact(tick, ctx.unit, ctx.formulaOnly);
    parts.push(
      `<line x1="${marginLeft}" y1="${y.toFixed(1)}" x2="${marginLeft + plotWidth}" y2="${y.toFixed(1)}" stroke="${GRID_COLOR}" stroke-dasharray="${tick === 0 ? "" : "3 3"}"/>`,
      `<text x="${marginLeft - 10}" y="${(y + 4).toFixed(1)}" text-anchor="end" font-family="${FONT_FAMILY}" font-size="11" fill="${TEXT_MUTED}">${escapeXml(label)}</text>`,
    );
  }

  for (const [index, time] of times.entries()) {
    if (!visibleXIndices.has(index)) continue;
    const x = xScale(time);
    if (x === undefined) continue;
    parts.push(
      `<text x="${x.toFixed(1)}" y="${plotBottom + 18}" text-anchor="middle" font-family="${FONT_FAMILY}" font-size="10" fill="${TEXT_MUTED}">${escapeXml(formatBucketTick(time, spanMs))}</text>`,
    );
  }

  const baselineY = yScale(Math.max(0, yScale.domain()[0] ?? 0));
  const legendEntries: { label: string; color: string }[] = [];

  for (const [seriesIndex, series] of ctx.series.entries()) {
    const strokeColor = resolvePaletteColor(series.color, seriesIndex, "line");
    const fillColor = resolvePaletteColor(
      series.fillColor,
      seriesIndex,
      "fill",
    );
    legendEntries.push({ label: series.label, color: strokeColor });

    const seriesMap = bySeries.get(series.id);
    const points = times.map((time) => ({
      time,
      value: seriesMap?.get(time) ?? null,
    }));

    if (filled) {
      const areaGen = d3Area<{ time: string; value: number | null }>()
        .defined((d) => d.value !== null)
        .x((d) => xScale(d.time) ?? marginLeft)
        .y0(baselineY)
        .y1((d) => yScale(d.value!));
      const areaPath = areaGen(points);
      if (areaPath) {
        parts.push(
          `<path d="${areaPath}" fill="${escapeXml(fillColor)}" fill-opacity="0.35" stroke="none"/>`,
        );
      }
    }

    const lineGen = d3Line<{ time: string; value: number | null }>()
      .defined((d) => d.value !== null)
      .x((d) => xScale(d.time) ?? marginLeft)
      .y((d) => yScale(d.value!));
    const linePath = lineGen(points);
    if (linePath) {
      parts.push(
        `<path d="${linePath}" fill="none" stroke="${escapeXml(strokeColor)}" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>`,
      );
    }

    const showDots = times.length <= 20;
    for (const [pointIndex, point] of points.entries()) {
      if (point.value === null) continue;
      const isolated =
        (pointIndex === 0 || points[pointIndex - 1]?.value === null) &&
        (pointIndex === points.length - 1 ||
          points[pointIndex + 1]?.value === null);
      if (!showDots && !isolated) continue;
      const x = xScale(point.time);
      if (x === undefined) continue;
      parts.push(
        `<circle cx="${x.toFixed(1)}" cy="${yScale(point.value).toFixed(1)}" r="3" fill="${escapeXml(strokeColor)}" stroke="${SURFACE_BG}" stroke-width="1"/>`,
      );
    }
  }

  const legend = renderLegend({
    entries: legendEntries,
    startY: plotBottom + 44,
    leftX: 20,
    maxWidth: CHART_WIDTH - 40,
  });
  const totalHeight = plotBottom + 36 + legend.height + 8;

  return wrapSvgFrame({
    width: CHART_WIDTH,
    height: totalHeight,
    title: ctx.title,
    subtitle: ctx.subtitle,
    body: [parts.join("\n"), legend.markup].filter(Boolean).join("\n"),
  });
}

function renderBarTimeSeriesChart(ctx: ChartRenderContext): string | null {
  const { times, bySeries } = buildTimeSeriesMatrix(
    ctx.series,
    ctx.values,
    ctx.bucketTimes,
  );
  if (times.length === 0) return null;

  let maxStack = 0;
  let minStack = 0;
  for (const time of times) {
    let posSum = 0;
    let negSum = 0;
    for (const series of ctx.series) {
      const value = bySeries.get(series.id)?.get(time) ?? null;
      if (value === null || !Number.isFinite(value)) continue;
      if (value >= 0) posSum += value;
      else negSum += value;
    }
    maxStack = Math.max(maxStack, posSum);
    minStack = Math.min(minStack, negSum);
  }
  if (maxStack === 0 && minStack === 0) {
    const hasAnyValue = ctx.values.some((v) => v.value !== null);
    if (!hasAnyValue) return null;
    maxStack = 1;
  }

  const marginLeft = 74;
  const marginRight = 24;
  const plotTop = 68;
  const plotHeight = 220;
  const plotBottom = plotTop + plotHeight;
  const plotWidth = CHART_WIDTH - marginLeft - marginRight;

  const xScale = scaleBand<string>()
    .domain(times)
    .range([marginLeft, marginLeft + plotWidth])
    .padding(0.22);
  const yScale = scaleLinear()
    .domain([minStack, maxStack])
    .nice(5)
    .range([plotBottom, plotTop]);

  const barWidth = Math.min(xScale.bandwidth(), 48);
  const barOffset = (xScale.bandwidth() - barWidth) / 2;

  const parts: string[] = [];
  for (const tick of yScale.ticks(5)) {
    const y = yScale(tick);
    const label = formatMetricCompact(tick, ctx.unit, ctx.formulaOnly);
    parts.push(
      `<line x1="${marginLeft}" y1="${y.toFixed(1)}" x2="${marginLeft + plotWidth}" y2="${y.toFixed(1)}" stroke="${GRID_COLOR}" stroke-dasharray="${tick === 0 ? "" : "3 3"}"/>`,
      `<text x="${marginLeft - 10}" y="${(y + 4).toFixed(1)}" text-anchor="end" font-family="${FONT_FAMILY}" font-size="11" fill="${TEXT_MUTED}">${escapeXml(label)}</text>`,
    );
  }

  const spanMs =
    times.length >= 2
      ? Math.abs(
          new Date(times[times.length - 1]!).getTime() -
            new Date(times[0]!).getTime(),
        )
      : 0;
  const visibleXIndices = pickTickIndices(times.length, 6);

  for (const [index, time] of times.entries()) {
    const bandX = xScale(time);
    if (bandX === undefined) continue;
    let posAcc = 0;
    let negAcc = 0;

    for (const [seriesIndex, series] of ctx.series.entries()) {
      const value = bySeries.get(series.id)?.get(time) ?? null;
      if (value === null || !Number.isFinite(value) || value === 0) continue;
      const color = resolvePaletteColor(series.fillColor, seriesIndex, "fill");
      const yStart = value >= 0 ? yScale(posAcc + value) : yScale(negAcc);
      const yEnd = value >= 0 ? yScale(posAcc) : yScale(negAcc + value);
      if (value >= 0) posAcc += value;
      else negAcc += value;
      const h = Math.max(1, yEnd - yStart);
      parts.push(
        `<rect x="${(bandX + barOffset).toFixed(1)}" y="${yStart.toFixed(1)}" width="${barWidth.toFixed(1)}" height="${h.toFixed(1)}" rx="2" fill="${escapeXml(color)}"/>`,
      );
    }

    if (visibleXIndices.has(index)) {
      const centerX = bandX + xScale.bandwidth() / 2;
      parts.push(
        `<text x="${centerX.toFixed(1)}" y="${plotBottom + 18}" text-anchor="middle" font-family="${FONT_FAMILY}" font-size="10" fill="${TEXT_MUTED}">${escapeXml(formatBucketTick(time, spanMs))}</text>`,
      );
    }
  }

  const legend = renderLegend({
    entries: ctx.series.map((series, index) => ({
      label: series.label,
      color: resolvePaletteColor(series.fillColor, index, "fill"),
    })),
    startY: plotBottom + 44,
    leftX: 20,
    maxWidth: CHART_WIDTH - 40,
  });
  const totalHeight = plotBottom + 36 + legend.height + 8;

  return wrapSvgFrame({
    width: CHART_WIDTH,
    height: totalHeight,
    title: ctx.title,
    subtitle: ctx.subtitle,
    body: [parts.join("\n"), legend.markup].filter(Boolean).join("\n"),
  });
}

function buildCategoryEntries(
  ctx: ChartRenderContext,
  sortDescending: boolean,
): { label: string; value: number; color: string }[] {
  const byId = new Map(
    ctx.series.map((series, index) => [series.id, { series, index }]),
  );
  const rows = ctx.values.filter(
    (row) => row.value !== null && Number.isFinite(row.value),
  );
  const ordered = [...rows];
  if (sortDescending) {
    ordered.sort((a, b) => (b.value ?? 0) - (a.value ?? 0));
  }
  const limit = Math.min(ctx.config.display.rowLimit ?? 100, 20);
  return ordered.slice(0, limit).map((row, fallbackIndex) => {
    const entry = byId.get(row.seriesId);
    const index = entry?.index ?? fallbackIndex;
    const label = entry?.series.label ?? row.queryLabel;
    const color = resolvePaletteColor(
      entry?.series.fillColor ?? "",
      index,
      "fill",
    );
    return { label, value: row.value!, color };
  });
}

function renderVerticalBarChart(ctx: ChartRenderContext): string | null {
  const entries = buildCategoryEntries(ctx, false);
  if (entries.length === 0) return null;

  const minVal = Math.min(0, ...entries.map((e) => e.value));
  const maxVal = Math.max(0, ...entries.map((e) => e.value));
  const yMax = computeYMax(minVal, maxVal);

  const marginLeft = 74;
  const marginRight = 24;
  const plotTop = 68;
  const plotHeight = 220;
  const plotBottom = plotTop + plotHeight;
  const plotWidth = CHART_WIDTH - marginLeft - marginRight;

  const keys = entries.map((_, i) => String(i));
  const xScale = scaleBand<string>()
    .domain(keys)
    .range([marginLeft, marginLeft + plotWidth])
    .padding(0.28);
  const yScale = scaleLinear()
    .domain([minVal, yMax])
    .nice(5)
    .range([plotBottom, plotTop]);
  const zeroY = yScale(0);
  const barWidth = Math.min(xScale.bandwidth(), 56);
  const barOffset = (xScale.bandwidth() - barWidth) / 2;

  const parts: string[] = [];
  for (const tick of yScale.ticks(5)) {
    const y = yScale(tick);
    const label = formatMetricCompact(tick, ctx.unit, ctx.formulaOnly);
    parts.push(
      `<line x1="${marginLeft}" y1="${y.toFixed(1)}" x2="${marginLeft + plotWidth}" y2="${y.toFixed(1)}" stroke="${GRID_COLOR}" stroke-dasharray="${tick === 0 ? "" : "3 3"}"/>`,
      `<text x="${marginLeft - 10}" y="${(y + 4).toFixed(1)}" text-anchor="end" font-family="${FONT_FAMILY}" font-size="11" fill="${TEXT_MUTED}">${escapeXml(label)}</text>`,
    );
  }

  const maxLabelChars = Math.max(8, Math.floor(plotWidth / entries.length / 7));
  for (const [index, entry] of entries.entries()) {
    const bandX = xScale(String(index));
    if (bandX === undefined) continue;
    const yVal = yScale(entry.value);
    const topY = Math.min(zeroY, yVal);
    const height = Math.max(1, Math.abs(zeroY - yVal));
    const x = bandX + barOffset;
    parts.push(
      `<rect x="${x.toFixed(1)}" y="${topY.toFixed(1)}" width="${barWidth.toFixed(1)}" height="${height.toFixed(1)}" rx="3" fill="${escapeXml(entry.color)}"/>`,
      `<text x="${(bandX + xScale.bandwidth() / 2).toFixed(1)}" y="${plotBottom + 18}" text-anchor="middle" font-family="${FONT_FAMILY}" font-size="10" fill="${TEXT_MUTED}">${escapeXml(truncateText(entry.label, maxLabelChars))}</text>`,
    );
    if (ctx.config.display.showValueLabels || entries.length <= 8) {
      const valueText = formatMetricCompact(
        entry.value,
        ctx.unit,
        ctx.formulaOnly,
      );
      parts.push(
        `<text x="${(bandX + xScale.bandwidth() / 2).toFixed(1)}" y="${(topY - 5).toFixed(1)}" text-anchor="middle" font-family="${FONT_FAMILY}" font-size="10" fill="${TEXT_PRIMARY}">${escapeXml(valueText)}</text>`,
      );
    }
  }

  return wrapSvgFrame({
    width: CHART_WIDTH,
    height: plotBottom + 36,
    title: ctx.title,
    subtitle: ctx.subtitle,
    body: parts.join("\n"),
  });
}

function renderHorizontalBarChart(ctx: ChartRenderContext): string | null {
  const hasExplicitOrder = ctx.config.queries.some(
    (query) => (query.orderBy?.length ?? 0) > 0,
  );
  const entries = buildCategoryEntries(ctx, !hasExplicitOrder);
  if (entries.length === 0) return null;

  const maxVal = Math.max(0, ...entries.map((e) => Math.abs(e.value)));
  const xDomainMax = maxVal === 0 ? 1 : maxVal;

  const labelWidth = 190;
  const valueWidth = 88;
  const leftMargin = 20;
  const rightMargin = 20;
  const barStartX = leftMargin + labelWidth;
  const barMaxWidth = CHART_WIDTH - barStartX - valueWidth - rightMargin;
  const rowHeight = 28;
  const plotTop = 68;

  const xScale = scaleLinear().domain([0, xDomainMax]).range([0, barMaxWidth]);
  const parts: string[] = [];

  for (const [index, entry] of entries.entries()) {
    const y = plotTop + index * rowHeight;
    const width = Math.max(2, xScale(Math.abs(entry.value)));
    const valueText = formatMetricFull(entry.value, ctx.unit, ctx.formulaOnly);
    parts.push(
      `<text x="${leftMargin}" y="${y + 15}" font-family="${FONT_FAMILY}" font-size="11" fill="${TEXT_PRIMARY}">${escapeXml(truncateText(entry.label, 28))}</text>`,
      `<rect x="${barStartX}" y="${y + 3}" width="${width.toFixed(1)}" height="16" rx="3" fill="${escapeXml(entry.color)}"/>`,
      `<text x="${CHART_WIDTH - rightMargin}" y="${y + 15}" text-anchor="end" font-family="${FONT_FAMILY}" font-size="11" fill="${TEXT_MUTED}">${escapeXml(valueText)}</text>`,
    );
  }

  return wrapSvgFrame({
    width: CHART_WIDTH,
    height: plotTop + entries.length * rowHeight + 18,
    title: ctx.title,
    subtitle: ctx.subtitle,
    body: parts.join("\n"),
  });
}

function renderPieChart(ctx: ChartRenderContext): string | null {
  const entries = buildCategoryEntries(ctx, false).filter((e) => e.value > 0);
  if (entries.length === 0) return null;

  const total = entries.reduce((sum, item) => sum + item.value, 0);
  if (total <= 0) return null;

  const cx = 170;
  const cy = 190;
  const outerRadius = 104;
  const innerRadius = 52;
  const pieGen = d3Pie<{ label: string; value: number; color: string }>()
    .sort(null)
    .value((d) => d.value);
  const arcGen = d3Arc<{
    startAngle: number;
    endAngle: number;
  }>()
    .innerRadius(innerRadius)
    .outerRadius(outerRadius);

  const slices = pieGen(entries);
  const parts: string[] = [];

  for (const slice of slices) {
    const d = arcGen(slice);
    if (!d) continue;
    parts.push(
      `<path d="${d}" transform="translate(${cx},${cy})" fill="${escapeXml(slice.data.color)}" stroke="${SURFACE_BG}" stroke-width="1.5"/>`,
    );
  }

  const legendX = 320;
  const legendStartY = 84;
  const rowHeight = 22;
  for (const [index, entry] of entries.entries()) {
    const y = legendStartY + index * rowHeight;
    const pct = ((entry.value / total) * 100).toFixed(1);
    const val = formatMetricCompact(entry.value, ctx.unit, ctx.formulaOnly);
    parts.push(
      `<rect x="${legendX}" y="${y - 9}" width="10" height="10" rx="2" fill="${escapeXml(entry.color)}"/>`,
      `<text x="${legendX + 16}" y="${y}" font-family="${FONT_FAMILY}" font-size="11" fill="${TEXT_PRIMARY}">${escapeXml(truncateText(entry.label, 30))}</text>`,
      `<text x="${CHART_WIDTH - 20}" y="${y}" text-anchor="end" font-family="${FONT_FAMILY}" font-size="11" fill="${TEXT_MUTED}">${escapeXml(`${val} (${pct}%)`)}</text>`,
    );
  }

  const height = Math.max(320, legendStartY + entries.length * rowHeight + 20);
  return wrapSvgFrame({
    width: CHART_WIDTH,
    height,
    title: ctx.title,
    subtitle: ctx.subtitle,
    body: parts.join("\n"),
  });
}

function renderHistogramChart(ctx: ChartRenderContext): string | null {
  const bins = ctx.values.filter(
    (v) => v.value !== null && Number.isFinite(v.value),
  );
  if (bins.length === 0) return null;

  const maxVal = Math.max(1, ...bins.map((b) => b.value!));
  const marginLeft = 64;
  const marginRight = 24;
  const plotTop = 68;
  const plotHeight = 220;
  const plotBottom = plotTop + plotHeight;
  const plotWidth = CHART_WIDTH - marginLeft - marginRight;

  const keys = bins.map((_, i) => String(i));
  const xScale = scaleBand<string>()
    .domain(keys)
    .range([marginLeft, marginLeft + plotWidth])
    .padding(0.14);
  const yScale = scaleLinear()
    .domain([0, maxVal])
    .nice(5)
    .range([plotBottom, plotTop]);
  const color = resolvePaletteColor(ctx.series[0]?.fillColor ?? "", 0, "fill");
  const visibleIndices = pickTickIndices(bins.length, 6);

  const parts: string[] = [];
  for (const tick of yScale.ticks(5)) {
    const y = yScale(tick);
    const label = formatMetricCompact(tick, "integer", false);
    parts.push(
      `<line x1="${marginLeft}" y1="${y.toFixed(1)}" x2="${marginLeft + plotWidth}" y2="${y.toFixed(1)}" stroke="${GRID_COLOR}" stroke-dasharray="${tick === 0 ? "" : "3 3"}"/>`,
      `<text x="${marginLeft - 10}" y="${(y + 4).toFixed(1)}" text-anchor="end" font-family="${FONT_FAMILY}" font-size="11" fill="${TEXT_MUTED}">${escapeXml(label)}</text>`,
    );
  }

  for (const [index, bin] of bins.entries()) {
    const x = xScale(String(index));
    if (x === undefined) continue;
    const y = yScale(bin.value!);
    const h = Math.max(1, plotBottom - y);
    parts.push(
      `<rect x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${xScale.bandwidth().toFixed(1)}" height="${h.toFixed(1)}" rx="2" fill="${escapeXml(color)}"/>`,
    );
    if (visibleIndices.has(index)) {
      parts.push(
        `<text x="${(x + xScale.bandwidth() / 2).toFixed(1)}" y="${plotBottom + 18}" text-anchor="middle" font-family="${FONT_FAMILY}" font-size="10" fill="${TEXT_MUTED}">${escapeXml(truncateText(bin.bin ?? "Bin", 16))}</text>`,
      );
    }
  }

  return wrapSvgFrame({
    width: CHART_WIDTH,
    height: plotBottom + 36,
    title: ctx.title,
    subtitle: ctx.subtitle,
    body: parts.join("\n"),
  });
}

const CHART_RENDERERS = {
  LINE_TIME_SERIES: (ctx: ChartRenderContext) =>
    renderLineOrAreaChart(ctx, false),
  AREA_TIME_SERIES: (ctx: ChartRenderContext) =>
    renderLineOrAreaChart(ctx, true),
  BAR_TIME_SERIES: (ctx: ChartRenderContext) => renderBarTimeSeriesChart(ctx),
  VERTICAL_BAR: (ctx: ChartRenderContext) => renderVerticalBarChart(ctx),
  HORIZONTAL_BAR: (ctx: ChartRenderContext) => renderHorizontalBarChart(ctx),
  PIE: (ctx: ChartRenderContext) => renderPieChart(ctx),
  NUMBER: (ctx: ChartRenderContext) => renderNumberChart(ctx),
  HISTOGRAM: (ctx: ChartRenderContext) => renderHistogramChart(ctx),
  // Pivot tables serialize directly as GFM Markdown tables instead of SVG images.
  PIVOT_TABLE: () => null,
} satisfies Record<ChartType, (ctx: ChartRenderContext) => string | null>;

export function renderReportChartSvg({
  title,
  config,
  timeRange,
  result,
}: RenderReportChartSvgParams): string | null {
  if (result.values.length === 0 || result.series.length === 0) return null;
  const groups = new Set(
    result.series.map((series) => chartUnitGroup(series.unit)),
  );
  if (groups.size > 1) return null;
  if (!result.values.some((row) => row.value !== null)) return null;

  const ctx: ChartRenderContext = {
    title: title || config.label || "Chart",
    subtitle: formatTimeRangeSubtitle(timeRange),
    config,
    series: result.series,
    values: result.values,
    bucketTimes: result.bucketTimes,
    unit: result.series[0]?.unit,
    formulaOnly: result.series.every((item) => isFormulaSeriesId(item.id)),
  };

  return CHART_RENDERERS[config.display.chartType](ctx);
}
