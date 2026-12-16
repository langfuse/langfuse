import { observationEvalVariableColumns } from "../features/evals/observationForEval";
import {
  EvalTargetObject,
  TRACE_TRANSCRIPT_EVAL_VARIABLE_COLUMN_ID,
} from "../features/evals/types";

const OBSERVATION_VARIABLE_COLUMN_IDS = observationEvalVariableColumns.map(
  ({ id }) => id,
);

/**
 * Columns a variable mapping can read for an evaluation target. Without a
 * target (evaluator definitions are not bound to one) both observation columns
 * and the transcript column are allowed.
 */
export function getEvalVariableColumnIds(targetObject?: string) {
  if (targetObject === undefined) {
    return [
      ...OBSERVATION_VARIABLE_COLUMN_IDS,
      TRACE_TRANSCRIPT_EVAL_VARIABLE_COLUMN_ID,
    ];
  }
  if (
    targetObject === EvalTargetObject.TRACE_TRANSCRIPT ||
    targetObject === EvalTargetObject.SESSION_TRANSCRIPT
  ) {
    return [TRACE_TRANSCRIPT_EVAL_VARIABLE_COLUMN_ID];
  }
  return OBSERVATION_VARIABLE_COLUMN_IDS;
}

/**
 * Variables mapped to a column the target does not provide, such as threads on
 * an observation rule. An empty column id is an unmapped placeholder, which
 * only observation targets accept: transcript evaluation reads every variable
 * from threads.
 */
export function findUnreadableVariables(
  mapping: { templateVariable: string; selectedColumnId: string }[],
  targetObject: string,
) {
  const columnIds = getEvalVariableColumnIds(targetObject);
  const acceptsPlaceholder = !columnIds.includes(
    TRACE_TRANSCRIPT_EVAL_VARIABLE_COLUMN_ID,
  );
  return mapping.flatMap(({ templateVariable, selectedColumnId }) =>
    (acceptsPlaceholder && selectedColumnId === "") ||
    columnIds.includes(selectedColumnId)
      ? []
      : [templateVariable],
  );
}
