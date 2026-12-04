import { type ScoreLevel } from "@/src/components/ScoreTag";
import {
  formatMetric,
  toFullMetricString,
} from "@/src/features/widgets/chart-library/utils";
import { type MetricUnit } from "@/src/features/widgets/chart-library/chart-props";
import { type ViewUnit } from "@/src/features/views/definition/schema";
import { toNumber, type Cell } from "@/src/features/views/data/table";

/** Seconds become milliseconds so both read through the dashboard formatter. */
export function chartUnit(unit: ViewUnit): {
  unit?: MetricUnit;
  scale: number;
} {
  if (unit === "ms") return { unit: "milliseconds", scale: 1 };
  if (unit === "s") return { unit: "milliseconds", scale: 1000 };
  if (unit === "usd") return { unit: "USD", scale: 1 };
  if (unit === "percent") return { scale: 100 };
  return { scale: 1 };
}

export function formatCell(value: Cell | undefined, unit: ViewUnit): string {
  if (unit === "datetime") {
    const date = value === null || value === undefined ? null : new Date(value);
    return date && !Number.isNaN(date.getTime()) ? date.toLocaleString() : "—";
  }
  const number = toNumber(value ?? null);
  if (number === null || typeof value !== "number") {
    if (value === null || value === undefined || value === "") return "—";
    return String(value);
  }
  const { unit: metricUnit, scale } = chartUnit(unit);
  const formatted = toFullMetricString(
    formatMetric(number * scale, {
      unit: metricUnit,
      style: "compact",
      maxCharacters: unit === "percent" ? 4 : undefined,
    }),
  );
  return unit === "percent" ? `${formatted}%` : formatted;
}

export function readScoreLevel(
  value: Cell | undefined,
): ScoreLevel | undefined {
  const level = String(value ?? "").toLowerCase();
  return level === "trace" ||
    level === "observation" ||
    level === "session" ||
    level === "experiment"
    ? level
    : undefined;
}
