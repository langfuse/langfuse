import { type FilterState } from "@langfuse/shared";
import { useTopicCostEstimate } from "./TopicCostEstimate";
import { TopicFacetUpdateDialogView } from "./TopicFacetUpdateDialogView";
import { useTopicFacetUpdates } from "./useTopicFacetUpdates";

/** Applies pending built-in facet updates, going forward or with a backfill. */
export function TopicFacetUpdateDialog({
  projectId,
  closeDialog,
}: {
  projectId: string;
  closeDialog: () => void;
}) {
  const { data, error, apply } = useTopicFacetUpdates(projectId);
  // Priced on the first affected map; the dialog multiplies by the trace count.
  const sample = data?.rules[0];
  const forecast = useTopicCostEstimate({
    projectId,
    filter: sample?.filter ?? [],
    facetIds: sample?.facetIds ?? [],
    source: "edit_map",
  });
  return (
    <TopicFacetUpdateDialogView
      // Remounts once the updates load, so the selection starts from them.
      key={data ? "loaded" : "loading"}
      updates={data?.updates ?? []}
      maps={(data?.rules ?? []).map((rule) => ({
        id: rule.id,
        name: rule.name,
        facetIds: rule.facetIds,
        filters: rule.filter.map(formatFilter),
      }))}
      perTraceUsd={forecast.estimate?.prices?.perTraceUsd ?? null}
      estimate={
        sample
          ? { starting: forecast.starting, onStart: forecast.onStart }
          : null
      }
      submitting={apply.isPending}
      error={apply.error?.message ?? error}
      onSubmit={(update) =>
        apply.mutate({ projectId, ...update }, { onSuccess: closeDialog })
      }
    />
  );
}

function formatFilter(filter: FilterState[number]): string {
  const value = Array.isArray(filter.value)
    ? filter.value.join(", ")
    : String(filter.value);
  return `${filter.column} ${filter.operator} ${value}`;
}
