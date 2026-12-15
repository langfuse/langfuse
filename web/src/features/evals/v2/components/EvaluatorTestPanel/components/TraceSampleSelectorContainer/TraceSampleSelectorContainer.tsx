import { EvalTargetObject } from "@langfuse/shared";

import type { AbsoluteTimeRange } from "@/src/utils/date-range-utils";
import { compactNumberFormatter } from "@/src/fns/formatting/compactNumberFormatter.pure";
import {
  SampleObservationSelectorBase,
  type SampleObservation,
} from "@/src/features/evals/v2/components/Evaluators/Testing/components/SampleObservationSelectorBase/SampleObservationSelectorBase";
import { resolveSelection } from "@/src/features/evals/v2/components/Evaluators/Testing/components/EvaluatorSampleObservationSelector/EvaluatorSampleObservationSelector";
import { TRACE_TRANSCRIPT_SAMPLE_FIELD_REGISTRY } from "@/src/features/evals/v2/constants/evaluatorSearchRegistry";
import { TRACE_FILTER_TOOLTIP } from "@/src/features/evals/v2/constants/ruleScopeCopy";
import { useEvaluatorSetupStore } from "@/src/features/evals/v2/store/evaluatorSetupStore/EvaluatorSetupStoreProvider";

const NO_LEADING_COLUMNS: Parameters<
  typeof SampleObservationSelectorBase
>[0]["leadingColumns"] = [];

const preserveObservedOptions: Parameters<
  typeof SampleObservationSelectorBase
>[0]["mapObservedOptions"] = (observed) => observed;

/** Trace-scope sample: rule filters and one matching trace at a time. */
export function TraceSampleSelectorContainer({
  projectId,
  timeRange,
  onOpenTrace,
}: {
  projectId: string;
  timeRange: AbsoluteTimeRange | null;
  onOpenTrace: (observation: SampleObservation) => void;
}) {
  const selectedObservationId = useEvaluatorSetupStore(
    (state) => state.selectedObservation?.id ?? null,
  );
  const filterState = useEvaluatorSetupStore(
    (state) => state.traceSampleFilter,
  );
  const actions = useEvaluatorSetupStore((state) => state.actions);

  return (
    <SampleObservationSelectorBase
      projectId={projectId}
      timeRange={timeRange}
      filterState={filterState}
      onFilterStateChange={actions.setTraceSampleFilter}
      previewFilters={filterState}
      tableName="evaluator-sample-traces"
      registry={TRACE_TRANSCRIPT_SAMPLE_FIELD_REGISTRY}
      selectedObservationId={selectedObservationId}
      onSelect={actions.setSelectedObservation}
      onOpenTrace={onOpenTrace}
      leadingColumns={NO_LEADING_COLUMNS}
      resolveSelection={resolveSelection}
      getRowClassName={undefined}
      filterDescription="A trace matches if at least one of its observations matches all filters. The rule you save uses these filters."
      filterTooltip={TRACE_FILTER_TOOLTIP}
      matchingDescription=""
      matchingTooltip=""
      filterTitle="Filter traces"
      formatCount={(count) =>
        `${compactNumberFormatter(count)} ${count === 1 ? "match" : "matches"}`
      }
      mapObservedOptions={preserveObservedOptions}
      samplePresentation="detail"
      targetObject={EvalTargetObject.TRACE_TRANSCRIPT}
    />
  );
}
