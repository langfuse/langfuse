import {
  chartThresholdListSchema,
  type ChartThreshold,
} from "@langfuse/shared/dashboards";
import { type DataPoint } from "./chart-props";

type NumberStatus = {
  color: "green" | "amber" | "red";
  label: string;
};

type BigNumberPresentation = {
  value: number;
  status: NumberStatus | null;
};

export type NumberTileDirection = "higher-is-better" | "lower-is-better";

type NumberTileBands =
  | { kind: "none" }
  | {
      kind: "bands";
      direction: NumberTileDirection;
      warning: number;
      critical: number;
    }
  | { kind: "custom" };

const WARNING_BAND = { color: "amber", label: "Warning" } as const;
const CRITICAL_BAND = { color: "red", label: "Critical" } as const;

/** Two labelled chart thresholds for the number-tile editor. */
export function thresholdsFromBands(
  direction: NumberTileDirection,
  warning: number,
  critical: number,
): ChartThreshold[] {
  const operator = direction === "higher-is-better" ? "LT" : "GT";
  return [
    { value: warning, operator, ...WARNING_BAND },
    { value: critical, operator, ...CRITICAL_BAND },
  ];
}

/** Reads the editor's warning and critical pair back out of chart thresholds. */
export function readNumberTileBands(
  thresholds: ChartThreshold[] | undefined,
): NumberTileBands {
  if (!thresholds || thresholds.length === 0) return { kind: "none" };
  if (thresholds.length !== 2) return { kind: "custom" };
  const warning = thresholds.find((threshold) => threshold.label === "Warning");
  const critical = thresholds.find(
    (threshold) => threshold.label === "Critical",
  );
  if (!warning || !critical) return { kind: "custom" };
  if (warning.operator !== critical.operator) return { kind: "custom" };
  if (warning.operator !== "LT" && warning.operator !== "GT")
    return { kind: "custom" };
  return {
    kind: "bands",
    direction:
      warning.operator === "LT" ? "higher-is-better" : "lower-is-better",
    warning: warning.value,
    critical: critical.value,
  };
}

/** Ordering error for the warning/critical pair. Other threshold lists are left alone. */
export function numberTileBandError(
  thresholds: ChartThreshold[] | undefined,
): string | null {
  const bands = readNumberTileBands(thresholds);
  if (bands.kind !== "bands") return null;
  if (!Number.isFinite(bands.warning) || !Number.isFinite(bands.critical))
    return "Enter a numeric threshold.";
  const higher = bands.direction === "higher-is-better";
  const ordered = higher
    ? bands.critical < bands.warning
    : bands.critical > bands.warning;
  if (ordered) return null;
  return higher
    ? "Critical must be below warning when higher values are better."
    : "Critical must be above warning when lower values are better.";
}

function breaches(value: number, threshold: ChartThreshold): boolean {
  switch (threshold.operator) {
    case "GT":
      return value > threshold.value;
    case "GTE":
      return value >= threshold.value;
    case "LT":
      return value < threshold.value;
    case "LTE":
      return value <= threshold.value;
    case "EQ":
      return Object.is(value, threshold.value);
    case "NEQ":
      return !Object.is(value, threshold.value);
  }
}

function severity(threshold: ChartThreshold): number {
  if (
    threshold.label === "Critical" ||
    threshold.color === "red" ||
    threshold.color === "rose"
  )
    return 3;
  if (
    threshold.label === "Warning" ||
    threshold.color === "amber" ||
    threshold.color === "yellow" ||
    threshold.color === "orange"
  )
    return 2;
  if (threshold.color === "green" || threshold.color === "emerald") return 0;
  return 1;
}

function tone(threshold: ChartThreshold): NumberStatus["color"] {
  const rank = severity(threshold);
  if (rank >= 3) return "red";
  if (rank === 0) return "green";
  return "amber";
}

/** The tile colour for a raw metric. No thresholds, or an invalid list, stays neutral. */
export function numberTileStatus(
  value: number,
  thresholds: ChartThreshold[] | undefined,
): NumberStatus | null {
  const parsed = chartThresholdListSchema.safeParse(thresholds ?? []);
  if (!parsed.success || parsed.data.length === 0) return null;
  const matched = parsed.data.filter((threshold) => breaches(value, threshold));
  if (matched.length === 0) return { color: "green", label: "Healthy" };
  const winner = matched.reduce((best, threshold) =>
    severity(threshold) > severity(best) ? threshold : best,
  );
  const color = tone(winner);
  return { color, label: winner.label ?? fallbackLabel(color) };
}

function fallbackLabel(color: NumberStatus["color"]): string {
  if (color === "red") return "Critical";
  if (color === "green") return "Healthy";
  return "Warning";
}

/** Resolves the numeric total and its status before the tile renders. */
export function prepareBigNumber(
  data: DataPoint[],
  thresholds?: ChartThreshold[],
): BigNumberPresentation | null {
  let value: number | null = null;
  for (const point of data) {
    if (point.metric === null) continue;
    if (typeof point.metric !== "number" || !Number.isFinite(point.metric))
      return null;
    value = (value ?? 0) + point.metric;
  }
  // No rows is a zero total. An explicit null measurement is missing, so it
  // stays uncoloured instead of becoming a fake zero.
  if (value === null)
    return data.length === 0 ? { value: 0, status: null } : null;
  return { value, status: numberTileStatus(value, thresholds) };
}
