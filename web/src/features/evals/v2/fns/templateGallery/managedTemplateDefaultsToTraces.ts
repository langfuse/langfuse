import { prepareModernRuleVariableMapping } from "@/src/features/evals/v2/fns/variableMapping/prepareModernRuleVariableMapping";
import type { NormalizedEvaluatorDefinition } from "@/src/features/evals/v2/server/evaluators/evaluatorTypes";
import type { ManagedTemplate } from "@/src/features/evals/v2/types/templateGallery";

import { managedTemplateToEvaluatorSetupDraft } from "./managedTemplateToEvaluatorSetupDraft";

/**
 * Only single-variable judge and decision-model templates bind cleanly to a
 * trace transcript without collapsing distinct fields (such as expected
 * output or context) onto the same threads column; managed code templates
 * read ctx.observation.
 */
export function managedTemplateDefaultsToTraces(
  subject: ManagedTemplate | NormalizedEvaluatorDefinition,
): boolean {
  const definition =
    "evaluator" in subject
      ? managedTemplateToEvaluatorSetupDraft(subject).definition
      : subject;

  if (definition.type === "CODE" || definition.vars.length !== 1) return false;

  const { defaultVariableMapping } = prepareModernRuleVariableMapping(
    definition.variableMapping,
    definition.type,
  );

  return !defaultVariableMapping.some(
    ({ selectedColumnId }) =>
      selectedColumnId === "experimentItemExpectedOutput" ||
      selectedColumnId === "experimentItemMetadata",
  );
}
