import {
  isTranscriptTargetObject,
  type EvalTargetObject,
} from "@langfuse/shared";

import {
  TRANSCRIPT_SOURCE_COLUMNS,
  type EvalVariableSourceColumn,
} from "@/src/features/evals/v2/contexts/EvalVariableSourceColumnsProvider";

/** Transcript rules map variables only to threads; observation rules keep the observation columns. */
export function ruleVariableSourceColumns(
  targetObject: EvalTargetObject,
  observationColumns: readonly EvalVariableSourceColumn[],
) {
  return isTranscriptTargetObject(targetObject)
    ? TRANSCRIPT_SOURCE_COLUMNS
    : observationColumns;
}
