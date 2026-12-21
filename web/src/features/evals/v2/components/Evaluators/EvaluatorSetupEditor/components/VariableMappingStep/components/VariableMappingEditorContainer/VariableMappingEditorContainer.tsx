import { memo, useMemo, useRef } from "react";
import { EvalTargetObject, isTextAdapterDecisionModel } from "@langfuse/shared";
import { useShallow } from "zustand/react/shallow";

import { DecisionModelStateEditor } from "@/src/features/evals/v2/components/Evaluators/DecisionModel/DecisionModelStateEditor/DecisionModelStateEditor";
import { VariableMapping } from "@/src/features/evals/v2/components/VariableMapping/VariableMapping";
import {
  EvalVariableSourceColumnsProvider,
  TRANSCRIPT_SOURCE_COLUMNS,
  useEvalVariableSourceColumns,
} from "@/src/features/evals/v2/contexts/EvalVariableSourceColumnsProvider";
import { previewOpenAIDecisionQuestions } from "@/src/features/evals/v2/fns/evaluators/decisionModelQuestions";
import { buildDecisionModelStateFields } from "@/src/features/evals/v2/fns/variableMapping/buildDecisionModelStateFields";
import { variableFieldsForTarget } from "@/src/features/evals/v2/fns/rules/transcriptAssignments";
import { buildEvaluatorVariableMappings } from "@/src/features/evals/v2/fns/variableMapping/buildEvaluatorVariableMappings";
import { useEvaluatorSessionSample } from "@/src/features/evals/v2/hooks/useEvaluatorSessionSample";
import { useEvaluatorSetupSample } from "@/src/features/evals/v2/hooks/useEvaluatorSetupSample";
import {
  useEvaluatorTraceSample,
  type TraceTranscriptUnavailableReason,
} from "@/src/features/evals/v2/hooks/useEvaluatorTraceSample";
import { useFallbackDecisionModel } from "@/src/features/evals/v2/hooks/useFallbackDecisionModel";
import { useEvaluatorSetupStore } from "@/src/features/evals/v2/store/evaluatorSetupStore/EvaluatorSetupStoreProvider";
import type { AbsoluteTimeRange } from "@/src/utils/date-range-utils";

const StableVariableMapping = memo(VariableMapping);

const SOURCE_UNAVAILABLE_MESSAGE =
  "Select a sample observation in the test panel to preview mapped values.";
const TRACE_SOURCE_UNAVAILABLE_MESSAGE =
  "Select a sample trace in the test panel to preview mapped values.";
const SESSION_SOURCE_UNAVAILABLE_MESSAGE =
  "Select a sample session in the test panel to preview mapped values.";
const SESSION_UNAVAILABLE_MESSAGES: Record<
  NonNullable<
    ReturnType<typeof useEvaluatorSessionSample>["unavailableReason"]
  >,
  string
> = {
  no_messages:
    "This session has no messages. Pick another session in the test panel.",
  too_large:
    "This session is too large to preview. Pick another session in the test panel.",
  too_many_observations:
    "This session has too many observations to preview. Pick another session in the test panel.",
};
const TRACE_UNAVAILABLE_MESSAGES: Record<
  TraceTranscriptUnavailableReason,
  string
> = {
  no_messages:
    "This trace has no messages. Pick another trace in the test panel.",
  too_large:
    "This trace exceeds the 1,000,000-character limit. Pick another trace in the test panel.",
  too_many_observations:
    "This trace has too many observations to preview. Pick another trace in the test panel.",
};

export function VariableMappingEditorContainer({
  projectId,
  sessionWindow,
}: {
  projectId: string;
  sessionWindow: AbsoluteTimeRange;
}) {
  const resolvedSample = useEvaluatorSetupSample(projectId);
  const traceSample = useEvaluatorTraceSample(projectId);
  const sessionSample = useEvaluatorSessionSample({ projectId, sessionWindow });
  const sourceColumns = useEvalVariableSourceColumns();
  const state = useEvaluatorSetupStore(
    useShallow((state) => ({
      type: state.type,
      promptMessages: state.promptMessages,
      stateKeys: state.stateKeys,
      questions: state.questions,
      variableFields: state.variableFields,
      selectedModel: state.selectedModel,
      activeMapping: state.activeMapping,
      selectedObservationId: state.selectedObservation?.id ?? null,
      targetObject: state.targetObject,
      actions: state.actions,
    })),
  );
  const mappings = useMemo(() => {
    const variableFields = variableFieldsForTarget(
      state.targetObject,
      state.variableFields,
    );
    return state.type === "DECISION_MODEL"
      ? buildDecisionModelStateFields({
          stateKeys: state.stateKeys,
          variableFields,
        })
      : buildEvaluatorVariableMappings({
          promptMessages: state.promptMessages,
          variableFields,
        });
  }, [
    state.type,
    state.stateKeys,
    state.promptMessages,
    state.variableFields,
    state.targetObject,
  ]);
  const fallbackDecisionModel = useFallbackDecisionModel(
    projectId,
    state.type === "DECISION_MODEL",
  );
  const decisionModel = state.selectedModel ?? fallbackDecisionModel;
  const lastCompletedSample = useRef(resolvedSample);

  if (!state.selectedObservationId) lastCompletedSample.current = null;
  else if (resolvedSample) lastCompletedSample.current = resolvedSample;

  const target = (() => {
    if (state.targetObject === EvalTargetObject.TRACE_TRANSCRIPT) {
      return {
        displayedSample: traceSample.sourceObject,
        sourceUnavailableMessage: traceSample.unavailableReason
          ? TRACE_UNAVAILABLE_MESSAGES[traceSample.unavailableReason]
          : TRACE_SOURCE_UNAVAILABLE_MESSAGE,
        sourceColumns: TRANSCRIPT_SOURCE_COLUMNS,
      };
    }
    if (state.targetObject === EvalTargetObject.SESSION_TRANSCRIPT) {
      return {
        displayedSample: sessionSample.sourceObject,
        sourceUnavailableMessage: sessionSample.unavailableReason
          ? SESSION_UNAVAILABLE_MESSAGES[sessionSample.unavailableReason]
          : SESSION_SOURCE_UNAVAILABLE_MESSAGE,
        sourceColumns: TRANSCRIPT_SOURCE_COLUMNS,
      };
    }
    return {
      displayedSample: resolvedSample ?? lastCompletedSample.current,
      sourceUnavailableMessage: SOURCE_UNAVAILABLE_MESSAGE,
      sourceColumns,
    };
  })();

  if (state.type === "DECISION_MODEL") {
    const sentQuestions =
      decisionModel != null && isTextAdapterDecisionModel(decisionModel.model)
        ? previewOpenAIDecisionQuestions(state.questions)
        : undefined;
    return (
      <EvalVariableSourceColumnsProvider value={target.sourceColumns}>
        <DecisionModelStateEditor
          fields={mappings.map(({ variable, fieldState }) => ({
            key: variable,
            fieldState,
          }))}
          activeMapping={state.activeMapping}
          onActiveMappingChange={state.actions.setActiveMapping}
          onChangeField={state.actions.setVariableField}
          onAddField={state.actions.addStateKey}
          onRenameField={state.actions.renameStateKey}
          onRemoveField={state.actions.removeStateKey}
          sentQuestions={sentQuestions}
          sourceObject={target.displayedSample}
          hasMatchingObservations={Boolean(target.displayedSample)}
          sourceUnavailableMessage={target.sourceUnavailableMessage}
        />
      </EvalVariableSourceColumnsProvider>
    );
  }

  return (
    <EvalVariableSourceColumnsProvider value={target.sourceColumns}>
      <StableVariableMapping
        mode="editable"
        mappings={mappings}
        activeMapping={state.activeMapping}
        onActiveMappingChange={state.actions.setActiveMapping}
        onChangeField={state.actions.setVariableField}
        sourceObject={target.displayedSample}
        hasMatchingObservations={Boolean(target.displayedSample)}
        sourceUnavailableMessage={target.sourceUnavailableMessage}
      />
    </EvalVariableSourceColumnsProvider>
  );
}
