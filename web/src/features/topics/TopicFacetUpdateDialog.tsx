import { type FilterState } from "@langfuse/shared";
import { api } from "@/src/utils/api";
import { useTopicCostEstimate } from "./TopicCostEstimate";
import { TopicFacetUpdateDialogView } from "./TopicFacetUpdateDialogView";

/** Applies pending built-in facet updates, going forward or with a backfill. */
export function TopicFacetUpdateDialog({
  projectId,
  closeDialog,
}: {
  projectId: string;
  closeDialog: () => void;
}) {
  const utils = api.useUtils();
  const query = api.topics.facetUpdates.useQuery({ projectId });
  // Priced on the first affected map; the dialog multiplies by the trace count.
  const sample = query.data?.rules[0];
  const forecast = useTopicCostEstimate({
    projectId,
    filter: sample?.filter ?? [],
    facetIds: sample?.facetIds ?? [],
    source: "edit_map",
  });
  const apply = api.topics.applyFacetUpdates.useMutation({
    onSuccess: async () => {
      await Promise.all([
        utils.topics.facetUpdates.invalidate({ projectId }),
        utils.topics.facets.invalidate({ projectId }),
        utils.topics.maps.invalidate({ projectId }),
      ]);
      closeDialog();
    },
  });
  return (
    <TopicFacetUpdateDialogView
      updates={query.data?.updates ?? []}
      maps={(query.data?.rules ?? []).map((rule) => ({
        id: rule.id,
        name: rule.name,
        filters: rule.filter.map(formatFilter),
      }))}
      perTraceUsd={forecast.estimate?.prices?.perTraceUsd ?? null}
      estimate={
        sample
          ? { starting: forecast.starting, onStart: forecast.onStart }
          : null
      }
      submitting={apply.isPending}
      error={apply.error?.message ?? query.error?.message ?? null}
      onSubmit={(update) => apply.mutate({ projectId, ...update })}
    />
  );
}

function formatFilter(filter: FilterState[number]): string {
  const value = Array.isArray(filter.value)
    ? filter.value.join(", ")
    : String(filter.value);
  return `${filter.column} ${filter.operator} ${value}`;
}
