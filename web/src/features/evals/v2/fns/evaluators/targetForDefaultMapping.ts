import {
  EvalTargetObject,
  EvalTemplateTypeEnum,
  isTranscriptTargetObject,
  TRANSCRIPT_EVAL_COLUMN,
} from "@langfuse/shared";

import { prepareModernRuleVariableMapping } from "@/src/features/evals/v2/fns/variableMapping/prepareModernRuleVariableMapping";
import type { NormalizedEvaluatorDefinition } from "@/src/features/evals/v2/server/evaluators/evaluatorTypes";
import type { EvaluatorTargetObject } from "@/src/features/evals/v2/store/evaluatorSetupStore/evaluatorSetupStore";

export type LinkedRule = { enabled: boolean; targetObject: string };

/**
 * The target an evaluator's default mapping reads. Saving on traces or sessions
 * overwrites a mapping of observation fields, so linked rules never outrank it.
 */
export function targetForDefaultMapping(
  definition: NormalizedEvaluatorDefinition,
  linkedRules: LinkedRule[],
): EvaluatorTargetObject {
  const linkedTargets = [
    ...linkedRules.filter((rule) => rule.enabled),
    ...linkedRules.filter((rule) => !rule.enabled),
  ].map((rule) => rule.targetObject);
  const [firstTarget] = linkedTargets;
  const firstRuleTarget =
    firstTarget && isTranscriptTargetObject(firstTarget)
      ? firstTarget
      : EvalTargetObject.EVENT;

  // The mapping of a code evaluator is internal and the same for every target.
  if (definition.type === EvalTemplateTypeEnum.CODE) return firstRuleTarget;

  const columns = prepareModernRuleVariableMapping(
    definition.variableMapping,
    definition.type,
  ).defaultVariableMapping.flatMap(({ selectedColumnId }) =>
    selectedColumnId ? [selectedColumnId] : [],
  );
  if (columns.length === 0) return firstRuleTarget;
  if (columns.some((column) => column !== TRANSCRIPT_EVAL_COLUMN)) {
    return EvalTargetObject.EVENT;
  }
  // Observation rules cannot read threads, so they never decide here.
  return (
    linkedTargets.find(isTranscriptTargetObject) ??
    EvalTargetObject.TRACE_TRANSCRIPT
  );
}
