import { TRACE_TRANSCRIPT_EVAL_COLUMN } from "@langfuse/shared";

import type {
  EvaluatorSetupDraft,
  ManagedTemplate,
} from "@/src/features/evals/v2/types/templateGallery";

function resolveTemplateVariableMapping(
  templateVariable: string,
  defaultMapping: { field: string },
  traceDefaultMapping: { jsonSelector: string | null } | undefined,
  useTraceDefaultMapping: boolean,
) {
  if (useTraceDefaultMapping && traceDefaultMapping) {
    return {
      templateVariable,
      selectedColumnId: TRACE_TRANSCRIPT_EVAL_COLUMN,
      jsonSelector: traceDefaultMapping.jsonSelector,
    };
  }
  return {
    templateVariable,
    selectedColumnId: defaultMapping.field,
    jsonSelector: null,
  };
}

function managedTemplateDefinition(
  evaluator: ManagedTemplate["evaluator"],
  useTraceDefaultMapping: boolean,
): EvaluatorSetupDraft["definition"] {
  switch (evaluator.type) {
    case "LLM_AS_JUDGE":
      return {
        type: evaluator.type,
        promptMessages: evaluator.promptMessages,
        provider: null,
        model: null,
        modelParams: null,
        vars: evaluator.variables.map(({ name }) => name),
        variableMapping: evaluator.variables.map(
          ({ name, defaultMapping, traceDefaultMapping }) =>
            resolveTemplateVariableMapping(
              name,
              defaultMapping,
              traceDefaultMapping,
              useTraceDefaultMapping,
            ),
        ),
        outputDefinition: evaluator.outputDefinition,
      };
    case "CODE":
      return {
        type: evaluator.type,
        sourceCode: evaluator.source,
        sourceCodeLanguage: evaluator.language,
      };
    case "DECISION_MODEL":
      return {
        type: evaluator.type,
        questions: evaluator.questions,
        provider: "",
        model: "",
        vars: evaluator.state.map(({ key }) => key),
        variableMapping: evaluator.state.map(
          ({ key, defaultMapping, traceDefaultMapping }) =>
            resolveTemplateVariableMapping(
              key,
              defaultMapping,
              traceDefaultMapping,
              useTraceDefaultMapping,
            ),
        ),
      };
  }
}

export function managedTemplateToEvaluatorSetupDraft(
  template: ManagedTemplate,
  options?: { traceEvalsAvailable?: boolean },
): EvaluatorSetupDraft {
  const useTraceDefaultMapping =
    Boolean(options?.traceEvalsAvailable) && template.target === "trace";
  const sourceCodeDrafts =
    template.evaluator.type === "CODE"
      ? {
          ...template.evaluator.sourceByLanguage,
          [template.evaluator.language]: template.evaluator.source,
        }
      : undefined;

  return {
    name: template.name,
    description: template.description,
    definition: managedTemplateDefinition(
      template.evaluator,
      useTraceDefaultMapping,
    ),
    ...(sourceCodeDrafts ? { sourceCodeDrafts } : {}),
  };
}
