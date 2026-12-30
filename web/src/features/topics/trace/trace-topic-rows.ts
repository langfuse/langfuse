import { type RouterOutputs } from "@/src/utils/api";
import { treemapBadgeColor } from "@/src/features/topics/topic-map-colors";
import { topicSummary, unassignedBadge } from "../topic-status-badges";

type TraceTopicFacet = RouterOutputs["topics"]["forTrace"][number];

/** A topic name with its facet label in front, since per-label topic names leave the label out. */
export const labeledTopicName = (
  result: Pick<TraceTopicFacet, "label" | "topicName">,
) =>
  result.label && result.topicName
    ? `${result.label}: ${result.topicName}`
    : (result.topicName ?? result.label);

/** An assigned topic's badge color: its label's picked color, as on the map, else its rank's. */
export const traceTopicColor = (
  result: Pick<TraceTopicFacet, "labelColor" | "topicIndex">,
) => result.labelColor ?? treemapBadgeColor(result.topicIndex);

function facetSummary({
  summary,
  outcome,
  label,
  labelColor,
}: TraceTopicFacet) {
  return topicSummary(
    { summary, outcome, labels: label ? [label] : undefined },
    label && labelColor ? new Map([[label, labelColor]]) : undefined,
  );
}

function unassignedRowValues(status: TraceTopicFacet) {
  const { badge } = facetSummary(status);
  if (badge) return [badge];
  if (status.outcome === "outlier") return [unassignedBadge];
  if (status.outcome === "awaiting_map") return [];
  return [{ text: "Not analyzed yet", color: "filled" as const }];
}

/**
 * One row per facet with its summary once. Each rule map that assigned the
 * trace adds a topic, captioned with its rule when there are several; without
 * any, the row shows at most one status or categorical label badge.
 */
export function traceTopicRows(facets: TraceTopicFacet[]) {
  const byFacet = new Map<string, TraceTopicFacet[]>();
  for (const facet of facets)
    byFacet.set(facet.facetId, [...(byFacet.get(facet.facetId) ?? []), facet]);
  return [...byFacet].map(([facetId, results]) => {
    const assigned = results.filter((result) => result.topicName);
    const status =
      results.find((result) => result.outcome !== "awaiting_map") ?? results[0];
    const summarySource = results.find((result) => result.summary) ?? status;
    return {
      id: facetId,
      label: results[0].name,
      description: facetSummary(summarySource).summary,
      values:
        assigned.length > 0
          ? assigned.map((result) => ({
              text: labeledTopicName(result)!,
              caption:
                assigned.length > 1
                  ? (result.ruleName ?? undefined)
                  : undefined,
              color: traceTopicColor(result),
            }))
          : unassignedRowValues(status),
    };
  });
}
