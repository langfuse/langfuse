import { useForm } from "react-hook-form";
import type { FilterState } from "@langfuse/shared";
import type { TopicFacet, TopicRule } from "@langfuse/shared/topics";
import { api } from "@/src/utils/api";
import {
  TOPIC_SETUP_BACKFILL_DAYS,
  topicLiveMapLimits,
  type TopicLiveMapPolicy,
} from "./topic-setup-flow";
import { TopicCostEstimate } from "./TopicCostEstimate";
import { useTopicTraceFilter } from "./useTopicTraceFilter";
import { TopicRuleDialogView } from "./TopicRuleDialogView";

type TopicRuleForm = {
  name: string;
  filter: FilterState;
  facetIds: string[];
  samplingPercent: number;
  paused: boolean;
};

/** Edits a map: filter, facets, live updates, sample rate and name. */
export function TopicRuleDialog({
  projectId,
  policy,
  topicsOff,
  facets,
  rule,
  closeDialog,
  onCreateFacet,
}: {
  projectId: string;
  policy: TopicLiveMapPolicy;
  topicsOff: boolean;
  facets: TopicFacet[];
  rule: TopicRule;
  closeDialog: () => void;
  /** Opens the new facet page; absent when the project cannot create facets. */
  onCreateFacet?: () => void;
}) {
  const form = useForm<TopicRuleForm>({
    defaultValues: {
      name: rule.name,
      filter: rule.filter,
      facetIds: rule.facetIds,
      samplingPercent: Math.round(rule.sampling * 1000) / 10,
      paused: rule.enabled === false,
    },
  });
  const {
    name,
    filter,
    facetIds,
    samplingPercent: requested,
    paused,
  } = form.watch();
  const { samplePercent, maxSamplePercent, requiredFilterMissing } =
    topicLiveMapLimits(policy, filter, requested);
  // The same rule filter, suggestions and matching-traces preview as setup.
  const traceFilter = useTopicTraceFilter({
    projectId,
    active: true,
    filters: filter,
    requiredFilterMissing,
    onFiltersChange: (next) => form.setValue("filter", next),
  });
  const utils = api.useUtils();
  const setEnabled = api.topics.setRuleEnabled.useMutation({
    onSuccess: () => utils.topics.maps.invalidate({ projectId }),
  });
  const save = api.topics.saveRule.useMutation({
    // Questions decide the page's tabs and trace lists, so refresh those too.
    onSuccess: () =>
      Promise.all([
        utils.topics.maps.invalidate({ projectId }),
        utils.topics.currentResults.invalidate({ projectId }),
        utils.topics.traces.invalidate({ projectId }),
      ]),
  });
  const filterError = traceFilter.error;
  const traceCounts = api.topics.setupTraceCounts.useQuery(
    { projectId, filter },
    { enabled: !paused && !filterError, retry: false },
  );
  const dailyTraces = traceCounts.data
    ? traceCounts.data.finished7d / TOPIC_SETUP_BACKFILL_DAYS
    : null;

  async function submit(values: TopicRuleForm) {
    await save.mutateAsync({
      projectId,
      id: rule.id,
      name: values.name.trim(),
      filter: values.filter,
      facetIds: values.facetIds,
      sampling: samplePercent / 100,
    });
    if (values.paused !== (rule.enabled === false))
      await setEnabled.mutateAsync({
        projectId,
        id: rule.id,
        enabled: !values.paused,
      });
    closeDialog();
  }

  return (
    <TopicRuleDialogView
      projectId={projectId}
      facets={facets}
      name={name}
      onNameChange={(next) => form.setValue("name", next)}
      filter={filter}
      onFilterChange={(next) => form.setValue("filter", next)}
      traceFilter={traceFilter}
      filterError={filterError}
      facetIds={facetIds}
      onFacetIdsChange={(next) => form.setValue("facetIds", next)}
      onCreateFacet={onCreateFacet}
      paused={paused}
      onPausedChange={(next) => form.setValue("paused", next)}
      topicsOff={topicsOff}
      samplingPercent={samplePercent}
      maxSamplePercent={maxSamplePercent}
      onSamplingPercentChange={(next) => form.setValue("samplingPercent", next)}
      dailyTraces={dailyTraces}
      costEstimateField={
        <TopicCostEstimate
          projectId={projectId}
          filter={filter}
          facetIds={filterError ? [] : facetIds}
          samplingPercent={samplePercent}
          dailyTraces={dailyTraces}
          backfillTraces={null}
          source="edit_map"
        />
      }
      canSave={
        name.trim().length > 0 && traceFilter.ready && facetIds.length > 0
      }
      saving={save.isPending || setEnabled.isPending}
      saveError={(save.error ?? setEnabled.error)?.message ?? null}
      onSave={() => {
        form
          .handleSubmit(submit)()
          .catch(() => undefined);
      }}
    />
  );
}
