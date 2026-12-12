import { primaryTopicLabel } from "@langfuse/shared/topics";
import { type RouterOutputs } from "@/src/utils/api";
import { treemapBadgeColor } from "@/src/features/topics/topic-map-colors";
import {
  categoryLabelColor,
  getTopicSummaryStatus,
  getTopicTraceDetailStatus,
  resolveTopicDisplaySummary,
} from "@/src/features/topics/topic-status-badges";

type TraceTopicFacet = RouterOutputs["topics"]["forTrace"][number];

function unassignedRowValues(status: TraceTopicFacet) {
  const nonComplete = getTopicSummaryStatus(status.outcome);
  if (nonComplete) {
    return [
      {
        text: nonComplete.label,
        color: nonComplete.color,
        leadingIcon: nonComplete.icon,
        tooltip: {
          originLabel: nonComplete.originLabel,
          description: nonComplete.description,
        },
      },
    ];
  }
  const category = primaryTopicLabel(status.labels);
  if (category) {
    return [
      {
        text: category,
        color: categoryLabelColor(category),
        tooltip: { originLabel: "Category label" },
      },
    ];
  }
  const detailStatus = getTopicTraceDetailStatus(status.outcome);
  if (detailStatus) {
    return [
      {
        text: detailStatus.label,
        color: detailStatus.color,
        leadingIcon: detailStatus.icon,
        tooltip: {
          originLabel: detailStatus.originLabel,
          description: detailStatus.description,
        },
      },
    ];
  }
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
    const description =
      resolveTopicDisplaySummary({
        summary: summarySource.summary,
        outcome: summarySource.outcome,
        labels: summarySource.labels,
      }) ?? undefined;

    return {
      id: facetId,
      label: results[0].name,
      description,
      values:
        assigned.length > 0
          ? assigned.map((result) => ({
              text: result.topicName!,
              caption:
                assigned.length > 1
                  ? (result.ruleName ?? undefined)
                  : undefined,
              color: treemapBadgeColor(result.topicIndex),
            }))
          : unassignedRowValues(status),
    };
  });
}
