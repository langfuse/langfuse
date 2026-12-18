import { type AbsoluteTimeRange } from "@langfuse/shared";

/** The window of equal length that ends where the range starts. */
export function previousRange(range: AbsoluteTimeRange): AbsoluteTimeRange {
  const from = range.from.getTime();
  return {
    from: new Date(from - (range.to.getTime() - from)),
    to: new Date(from),
  };
}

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
  const suffix = unit === "percent" ? "%" : "";
  if (change === 0) return "0" + suffix;
  return (change > 0 ? "+" : "−") + Math.abs(change) + suffix;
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
