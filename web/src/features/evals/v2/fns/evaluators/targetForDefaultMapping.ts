import {
  EvalTargetObject,
  EvalTemplateTypeEnum,
  TRANSCRIPT_EVAL_COLUMN,
} from "@langfuse/shared";

import { prepareModernRuleVariableMapping } from "@/src/features/evals/v2/fns/variableMapping/prepareModernRuleVariableMapping";
import type { NormalizedEvaluatorDefinition } from "@/src/features/evals/v2/server/evaluators/evaluatorTypes";
import type { EvaluatorTargetObject } from "@/src/features/evals/v2/store/evaluatorSetupStore/evaluatorSetupStore";

/** The trace or session target of an evaluator's linked rules. */
export type LinkedTargetObject = Exclude<
  EvaluatorTargetObject,
  typeof EvalTargetObject.EVENT
>;

/**
 * The target an evaluator's default mapping reads. Saving on traces or sessions
 * overwrites a mapping of observation fields, so linked rules never outrank it.
 */
export function targetForDefaultMapping(
  definition: NormalizedEvaluatorDefinition,
  linkedTargetObject: LinkedTargetObject | undefined,
): EvaluatorTargetObject {
  // The mapping of a code evaluator is internal and the same for every target.
  if (definition.type === EvalTemplateTypeEnum.CODE) {
    return linkedTargetObject ?? EvalTargetObject.EVENT;
  }

  const columns = prepareModernRuleVariableMapping(
    definition.variableMapping,
    definition.type,
  ).defaultVariableMapping.flatMap(({ selectedColumnId }) =>
    selectedColumnId ? [selectedColumnId] : [],
  );
  if (columns.some((column) => column !== TRANSCRIPT_EVAL_COLUMN)) {
    return EvalTargetObject.EVENT;
  }
  return (
    linkedTargetObject ??
    (columns.length > 0
      ? EvalTargetObject.TRACE_TRANSCRIPT
      : EvalTargetObject.EVENT)
  );
}
