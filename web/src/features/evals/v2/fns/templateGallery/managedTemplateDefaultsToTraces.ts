import { prepareModernRuleVariableMapping } from "@/src/features/evals/v2/fns/variableMapping/prepareModernRuleVariableMapping";
import type { ManagedTemplate } from "@/src/features/evals/v2/types/templateGallery";

import { managedEvaluatorTemplateService } from "./managedEvaluatorTemplateService";
import { managedTemplateToEvaluatorSetupDraft } from "./managedTemplateToEvaluatorSetupDraft";

/**
 * Managed code templates opt into traces via `evaluator.target === "trace"`.
 * Single-variable judge and decision-model templates bind cleanly to a trace
 * transcript without collapsing distinct fields (such as expected output or
 * context) onto the same threads column.
 */
export function managedTemplateDefaultsToTraces(
  subject: ManagedTemplate | string,
): boolean {
  const template =
    typeof subject === "string"
      ? managedEvaluatorTemplateService.get(subject)
      : subject;
  if (!template) return false;

  if (template.evaluator.type === "CODE") {
    return template.evaluator.target === "trace";
  }

  const definition = managedTemplateToEvaluatorSetupDraft(template).definition;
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
