import {
  EvalTargetObject,
  TRACE_TRANSCRIPT_EVAL_COLUMN,
} from "@langfuse/shared";

import { traceTranscriptDefaultField } from "@/src/features/evals/v2/fns/rules/traceTranscriptDefaultField";
import type { EvaluatorTargetObject } from "@/src/features/evals/v2/store/evaluatorSetupStore/evaluatorSetupStore";
import type { VariableFieldState } from "@/src/features/evals/v2/types/variableMapping";

/** The mapping the test panel runs on and a save persists. */
export function variableFieldsForTarget(
  targetObject: EvaluatorTargetObject,
  variableFields: Record<string, VariableFieldState>,
) {
  if (targetObject !== EvalTargetObject.TRACE_TRANSCRIPT) return variableFields;
  return Object.fromEntries(
    Object.entries(variableFields).map(([variable, field]) => [
      variable,
      field.selectedColumnId === TRACE_TRANSCRIPT_EVAL_COLUMN
        ? field
        : traceTranscriptDefaultField(),
    ]),
  );
}
