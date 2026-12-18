import {
  EvalTargetObject,
  isTraceTranscriptEvalType,
  isTranscriptTargetObject,
} from "@langfuse/shared";

import { Stepper } from "@/src/components/design-system/Stepper/Stepper";
import { EvaluatorAssignmentsEditor } from "@/src/features/evals/v2/components/Rules/EvaluatorAssignmentsEditor/EvaluatorAssignmentsEditor";
import {
  EvalVariableSourceColumnsProvider,
  useEvalVariableSourceColumns,
} from "@/src/features/evals/v2/contexts/EvalVariableSourceColumnsProvider";
import { buildSelectedSampleObject } from "@/src/features/evals/v2/fns/evaluatorTesting/buildSelectedSampleObject";
import { ruleVariableSourceColumns } from "@/src/features/evals/v2/fns/rules/ruleVariableSourceColumns";
import {
  useTraceSampleTranscript,
  type TraceTranscriptUnavailableReason,
} from "@/src/features/evals/v2/hooks/useEvaluatorTraceSample";
import { useEvalCapture } from "@/src/features/evals/v2/hooks/useEvalCapture";
import { useRuleSetupStore } from "@/src/features/evals/v2/stores/RuleSetupStoreProvider";
import type { RuleEvaluatorOption } from "@/src/features/evals/v2/types/rules";
import { useViewCapture } from "@/src/features/posthog-analytics/useViewCapture";
import { api, sendAsPostOption } from "@/src/utils/api";
import { useRuleCostEstimate } from "@/src/features/evals/v2/hooks/useRuleCostEstimate";
import { formatUsd } from "@/src/fns/formatting/formatUsd.pure";
import { InfoHint } from "@/src/components/design-system/InfoHint/InfoHint";

const RULE_TRACE_UNAVAILABLE_MESSAGES: Record<
  TraceTranscriptUnavailableReason,
  string
> = {
  no_messages: "This trace has no messages to preview.",
  too_large: "This trace exceeds the 1,000,000-character limit.",
  too_many_observations: "This trace exceeds the observations limit.",
};

export function RuleEvaluatorsStep({
  projectId,
  evaluatorOptions,
  search,
  onSearchChange,
}: {
  projectId: string;
  evaluatorOptions: RuleEvaluatorOption[];
  search: string;
  onSearchChange: (search: string) => void;
}) {
  const selectedObservation = useRuleSetupStore(
    (state) => state.selectedObservation,
  );
  const targetObject = useRuleSetupStore((state) => state.targetObject);
  const isTranscript = isTranscriptTargetObject(targetObject);
  const isTraceTranscript = targetObject === EvalTargetObject.TRACE_TRANSCRIPT;
  const transcriptNoun = isTraceTranscript ? "trace" : "session";
  const observationColumns = useEvalVariableSourceColumns();
  const sourceColumns = ruleVariableSourceColumns(
    targetObject,
    observationColumns,
  );
  const traceSample = useTraceSampleTranscript({
    projectId,
    sample: selectedObservation,
    enabled: isTraceTranscript,
  });
  const hasAssignments = useRuleSetupStore(
    (state) => state.assignments.length > 0,
  );
  const capture = useEvalCapture();
  // A disabled query still returns cached data, so only trace rules read the trace sample.
  const unavailableReason = isTraceTranscript
    ? traceSample.unavailableReason
    : null;
  // The reason only shows inside an attached evaluator's mapping.
  useViewCapture(
    unavailableReason && hasAssignments
      ? (selectedObservation?.traceId ?? null)
      : null,
    () => {
      if (!unavailableReason) return;
      capture("evaluators:trace_sample_unavailable", {
        reason: unavailableReason,
        surface: "rule_dialog",
      });
    },
  );
  const selectedObservationDetails = api.events.experimentBatchIO.useQuery(
    {
      projectId,
      observations: [
        {
          id: selectedObservation?.id ?? "",
          traceId: selectedObservation?.traceId ?? "",
        },
      ],
      minStartTime: selectedObservation?.startTime ?? new Date(0),
      maxStartTime: selectedObservation?.startTime ?? new Date(0),
      truncated: false,
      includeToolCalls: true,
    },
    {
      ...sendAsPostOption,
      enabled: Boolean(
        !isTranscript &&
        selectedObservation?.id &&
        selectedObservation.traceId &&
        selectedObservation.startTime,
      ),
      select: (data) => data[0],
    },
  );
  const target = isTranscript
    ? {
        noun: `${transcriptNoun}s`,
        evaluatorOptions: evaluatorOptions.filter(({ type }) =>
          isTraceTranscriptEvalType(type),
        ),
        // Session rules have no sample loader, so their mappings go unvalidated.
        sampleObject: isTraceTranscript ? traceSample.sourceObject : null,
        sourceUnavailableMessage: unavailableReason
          ? RULE_TRACE_UNAVAILABLE_MESSAGES[unavailableReason]
          : `No sample ${transcriptNoun} is available to validate JSON paths.`,
        emptyDescription: `Attach an evaluator to run on matching ${transcriptNoun}s.`,
      }
    : {
        noun: "observations",
        evaluatorOptions,
        sampleObject: buildSelectedSampleObject({
          observation: selectedObservation,
          eventDetails: selectedObservationDetails.data,
        }),
        sourceUnavailableMessage: undefined,
        emptyDescription: undefined,
      };
  const costEstimate = useRuleCostEstimate({ projectId });
  const availableEstimates = costEstimate.estimates.filter(
    (estimate) => estimate.estimatedCostUsd !== null,
  );
  const totalCostUsd = availableEstimates.reduce(
    (total, estimate) => total + (estimate.estimatedCostUsd ?? 0),
    0,
  );
  const total = hasAssignments && !isTranscript && (
    <div className="w-48 border-t pt-2 text-right text-sm">
      {availableEstimates.length > 0 && (
        <div>
          <div className="flex items-center justify-end gap-1.5">
            <p className="font-mono leading-none font-bold whitespace-nowrap tabular-nums">
              ≈{" "}
              {formatUsd(totalCostUsd, {
                minimumFractionDigits: 2,
                maximumFractionDigits: 2,
              })}
            </p>
            <InfoHint
              label="About total estimated LLM costs"
              content="Sum of the available weekly LLM cost estimates for attached evaluators."
            />
          </div>
          <p className="text-muted-foreground text-xs whitespace-nowrap">
            estimated LLM costs / week
          </p>
        </div>
      )}
      {availableEstimates.length === 0 &&
        costEstimate.status === "estimating" && (
          <div className="bg-skeleton ml-auto h-5 w-28 rounded-md" />
        )}
      {availableEstimates.length === 0 &&
        costEstimate.status !== "estimating" && (
          <div>
            <p className="font-mono font-bold">Unavailable</p>
            <p className="text-muted-foreground text-xs whitespace-nowrap">
              estimated LLM costs / week
            </p>
          </div>
        )}
    </div>
  );

  return (
    <Stepper
      number={2}
      title="Attach evaluators"
      description={`Choose which evaluators should run on matching ${target.noun}.`}
    >
      <EvalVariableSourceColumnsProvider value={sourceColumns}>
        <EvaluatorAssignmentsEditor
          evaluatorOptions={target.evaluatorOptions}
          search={search}
          onSearchChange={onSearchChange}
          sampleObject={target.sampleObject}
          sourceUnavailableMessage={target.sourceUnavailableMessage}
          emptyDescription={target.emptyDescription}
          costEstimates={costEstimate.estimates}
          estimatingEvaluatorIds={costEstimate.estimatingEvaluatorIds}
          footerTrailing={total}
        />
      </EvalVariableSourceColumnsProvider>
      {costEstimate.status === "error" && hasAssignments ? (
        <p className="text-muted-foreground text-xs">
          Cost estimates are temporarily unavailable.
        </p>
      ) : null}
    </Stepper>
  );
}
