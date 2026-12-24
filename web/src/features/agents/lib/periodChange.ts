import { type AbsoluteTimeRange } from "@langfuse/shared";

/** The window of equal length that ends where the range starts. */
export function previousRange(range: AbsoluteTimeRange): AbsoluteTimeRange {
  const from = range.from.getTime();
  return {
    from: new Date(from - (range.to.getTime() - from)),
    to: new Date(from),
  };
}

const signed = (change: number, suffix: string) =>
  change === 0
    ? "0" + suffix
    : (change > 0 ? "+" : "−") + Math.abs(change) + suffix;

/**
 * Signed change of a value against the previous period: a whole percent or the
 * plain difference. Null when either value is unknown or the previous one is 0.
 */
export function changeText(
  current: number | null | undefined,
  previous: number | null | undefined,
  unit: "percent" | "count",
): string | null {
  if (typeof current !== "number" || typeof previous !== "number") return null;
  if (!(previous > 0)) return null;
  const change =
    unit === "percent"
      ? Math.round(((current - previous) / previous) * 100)
      : current - previous;
  if (!Number.isFinite(change)) return null;
  return signed(change, unit === "percent" ? "%" : "");
}

/**
 * Signed change of a rate against the previous period in percentage points, to
 * one decimal. Unlike a percent, it also reads when the previous rate is 0.
 * Null when either rate is unknown.
 */
export function pointsChange(
  current: number | null | undefined,
  previous: number | null | undefined,
): string | null {
  if (typeof current !== "number" || typeof previous !== "number") return null;
  const points = Math.round((current - previous) * 1000) / 10;
  if (!Number.isFinite(points)) return null;
  return signed(points, " pts");
}

/**
 * How a signed change reads when `better` names the direction that is good
 * news: more runs, less latency. Null when nothing changed.
 */
export function changeTone(
  change: string,
  better: "more" | "less",
): "good" | "bad" | null {
  if (change.startsWith("+")) return better === "more" ? "good" : "bad";
  if (change.startsWith("−")) return better === "less" ? "good" : "bad";
  return null;
}
