import { formatNumber } from "./formatNumber.pure";

export const formatTokenCounts = (
  inputUsage?: number | null,
  outputUsage?: number | null,
  totalUsage?: number | null,
  showLabels = false,
): string => {
  if (!inputUsage && !outputUsage && !totalUsage) return "";

  return showLabels
    ? `${formatNumber(inputUsage ?? 0, 0)} prompt → ${formatNumber(outputUsage ?? 0, 0)} completion (∑ ${formatNumber(totalUsage ?? 0, 0)})`
    : `${formatNumber(inputUsage ?? 0, 0)} → ${formatNumber(outputUsage ?? 0, 0)} (∑ ${formatNumber(totalUsage ?? 0, 0)})`;
};
