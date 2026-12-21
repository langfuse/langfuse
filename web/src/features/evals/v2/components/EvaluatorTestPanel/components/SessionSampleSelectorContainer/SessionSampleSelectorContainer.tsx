import { EvalTargetObject } from "@langfuse/shared";

import type { AbsoluteTimeRange } from "@/src/utils/date-range-utils";
import { formatNumber } from "@/src/fns/formatting/formatNumber.pure";
import { EvaluatorSessionSampleDetail } from "@/src/features/evals/v2/components/Evaluators/Testing/components/EvaluatorSessionSampleDetail/EvaluatorSessionSampleDetail";
import { SampleObservationSelectorBase } from "@/src/features/evals/v2/components/Evaluators/Testing/components/SampleObservationSelectorBase/SampleObservationSelectorBase";
import { resolveSelection } from "@/src/features/evals/v2/components/Evaluators/Testing/components/EvaluatorSampleObservationSelector/EvaluatorSampleObservationSelector";
import { TRANSCRIPT_SAMPLE_FIELD_REGISTRIES } from "@/src/features/evals/v2/constants/evaluatorSearchRegistry";
import { SESSION_FILTER_TOOLTIP } from "@/src/features/evals/v2/constants/ruleScopeCopy";
import { useEvaluatorSetupStore } from "@/src/features/evals/v2/store/evaluatorSetupStore/EvaluatorSetupStoreProvider";

type BaseProps = Parameters<typeof SampleObservationSelectorBase>[0];

const NO_LEADING_COLUMNS: BaseProps["leadingColumns"] = [];

const preserveObservedOptions: BaseProps["mapObservedOptions"] = (observed) =>
  observed;

// The session detail owns the selected session; no observation is ever selected.
const ignoreObservation = () => {};

/** Session-scope sample: rule filters and one matching session at a time. */
export function SessionSampleSelectorContainer({
  projectId,
  timeRange,
  sessionWindow,
}: {
  projectId: string;
  timeRange: AbsoluteTimeRange | null;
  sessionWindow: AbsoluteTimeRange;
}) {
  const filterState = useEvaluatorSetupStore(
    (state) => state.sessionSampleFilter,
  );
  const setSessionSampleFilter = useEvaluatorSetupStore(
    (state) => state.actions.setSessionSampleFilter,
  );

  return (
    <SampleObservationSelectorBase
      projectId={projectId}
      timeRange={timeRange}
      filterState={filterState}
      onFilterStateChange={setSessionSampleFilter}
      previewFilters={filterState}
      tableName="evaluator-sample-sessions"
      registry={
        TRANSCRIPT_SAMPLE_FIELD_REGISTRIES[EvalTargetObject.SESSION_TRANSCRIPT]
      }
      selectedObservationId={null}
      onSelect={ignoreObservation}
      onOpenTrace={ignoreObservation}
      leadingColumns={NO_LEADING_COLUMNS}
      resolveSelection={resolveSelection}
      getRowClassName={undefined}
      filterDescription="A session matches if at least one of its observations matches all filters."
      filterTooltip={SESSION_FILTER_TOOLTIP}
      matchingDescription=""
      matchingTooltip=""
      filterTitle="Filter sessions"
      formatCount={(count) =>
        `${formatNumber(count, { notation: "compact" })} ${count === 1 ? "match" : "matches"}`
      }
      mapObservedOptions={preserveObservedOptions}
      samplePresentation="detail"
      renderSampleDetail={(title) => (
        <EvaluatorSessionSampleDetail
          projectId={projectId}
          title={title}
          sessionWindow={sessionWindow}
          filter={filterState}
        />
      )}
      targetObject={EvalTargetObject.SESSION_TRANSCRIPT}
    />
  );
}
