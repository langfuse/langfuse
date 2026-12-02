import type { TopicSummary } from "@langfuse/shared/topics";

export type TopicModelUsage = Pick<
  TopicSummary,
  | "providedUsageDetails"
  | "usageDetails"
  | "providedCostDetails"
  | "costDetails"
>;

/** @knipignore Tests exercise the oversized-summary path relative to the current limit. */
export const MAX_TOPIC_SUMMARY_CHARACTERS = 2000;

export function topicSummaryOutputError(
  output: {
    summary: string;
    status: "applicable" | "not_applicable" | "insufficient_input";
    label?: string;
  },
  allowedLabels?: readonly string[],
): string | undefined {
  const summary = output.summary.trim();
  // Models sometimes add text to a non-applicable result; callers keep the status and drop the text.
  // An empty applicable summary is stored as insufficient input before this check.
  if (
    output.status === "applicable" &&
    summary.length > MAX_TOPIC_SUMMARY_CHARACTERS
  )
    return "Applicable facet summary must contain a concise summary.";
  if (
    output.status === "applicable" &&
    allowedLabels &&
    allowedLabels.length > 0
  ) {
    const label = output.label?.trim() ?? "";
    if (!allowedLabels.includes(label))
      return "Applicable labeled facet summary must select a configured category label.";
  }
}

// Token counts are stored as integers and costs with 12 decimals.
const COST_UNITS = 1e12;

function mergeDetails(
  summary: Record<string, number>,
  embedding: Record<string, number>,
  units: number,
): Record<string, number> {
  const details = { ...summary, ...embedding };
  const total = (stage: Record<string, number>) =>
    Math.round(
      (stage.total ??
        Object.values(stage).reduce((sum, value) => sum + value, 0)) * units,
    );
  if (Object.keys(details).length > 0)
    details.total = (total(summary) + total(embedding)) / units;
  return details;
}

export function mergeTopicModelUsage(
  summary: TopicModelUsage,
  embedding: TopicModelUsage,
): TopicModelUsage {
  return {
    providedUsageDetails: mergeDetails(
      summary.providedUsageDetails,
      embedding.providedUsageDetails,
      1,
    ),
    usageDetails: mergeDetails(summary.usageDetails, embedding.usageDetails, 1),
    providedCostDetails: mergeDetails(
      summary.providedCostDetails,
      embedding.providedCostDetails,
      COST_UNITS,
    ),
    costDetails: mergeDetails(
      summary.costDetails,
      embedding.costDetails,
      COST_UNITS,
    ),
  };
}

function splitDetails(
  details: Record<string, number>,
  count: number,
  units: number,
): Record<string, number>[] {
  const shares = Array.from(
    { length: count },
    () => ({}) as Record<string, number>,
  );
  const { total, ...parts } = details;
  const split = (key: string, value: number) => {
    const scaled = Math.round(value * units);
    const base = Math.floor(scaled / count);
    // The remainder goes to the first rows, so the shares add up to the value.
    shares.forEach((share, index) => {
      share[key] = (base + (index < scaled - base * count ? 1 : 0)) / units;
    });
  };
  for (const [key, value] of Object.entries(parts)) split(key, value);
  if (total === undefined) return shares;
  const unit = (value: number) => Math.round(value * units);
  const sum = (values: number[]) => values.reduce((a, b) => a + unit(b), 0);
  // A total that is the sum of its parts stays the sum of each row's own parts.
  if (unit(total) === sum(Object.values(parts)))
    for (const share of shares) share.total = sum(Object.values(share)) / units;
  else split("total", total);
  return shares;
}

/** Splits one call's usage evenly across the rows it produced. */
export function splitTopicModelUsage(
  usage: TopicModelUsage,
  count: number,
): TopicModelUsage[] {
  const providedUsage = splitDetails(usage.providedUsageDetails, count, 1);
  const usageDetails = splitDetails(usage.usageDetails, count, 1);
  const providedCost = splitDetails(
    usage.providedCostDetails,
    count,
    COST_UNITS,
  );
  const costDetails = splitDetails(usage.costDetails, count, COST_UNITS);
  return Array.from({ length: count }, (_, index) => ({
    providedUsageDetails: providedUsage[index],
    usageDetails: usageDetails[index],
    providedCostDetails: providedCost[index],
    costDetails: costDetails[index],
  }));
}
