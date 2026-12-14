import { z } from "zod";
import {
  DECISION_MODEL_CONNECTIONS_HINT,
  EvalTemplateType,
} from "@langfuse/shared";

import { managedEvaluatorTemplateService } from "@/src/features/evals/v2/fns/templateGallery/managedEvaluatorTemplateService";
import type { ManagedTemplate } from "@/src/features/evals/v2/types/templateGallery";
import { defineTool } from "@/src/features/mcp/core/define-tool";
import { runMcpTool } from "@/src/features/mcp/core/run-mcp-tool";

const ListManagedEvaluatorTemplatesInput = z.object({
  search: z.string().trim().max(200).optional(),
  category: z.string().trim().min(1).optional(),
  type: z
    .enum([
      EvalTemplateType.LLM_AS_JUDGE,
      EvalTemplateType.CODE,
      EvalTemplateType.DECISION_MODEL,
    ])
    .optional(),
});

function mapManagedEvaluatorForMcp(evaluator: ManagedTemplate["evaluator"]) {
  switch (evaluator.type) {
    case EvalTemplateType.CODE:
      return {
        type: evaluator.type,
        language: evaluator.language,
        source: evaluator.sourceByLanguage[evaluator.language],
      };
    case EvalTemplateType.LLM_AS_JUDGE:
      return {
        type: evaluator.type,
        promptMessages: evaluator.promptMessages,
        variables: evaluator.variables,
        outputDefinition: evaluator.outputDefinition,
      };
    case EvalTemplateType.DECISION_MODEL:
      return {
        type: evaluator.type,
        questions: evaluator.questions,
        state: evaluator.state,
      };
  }
}

function mapManagedTemplateForMcp(template: ManagedTemplate) {
  return {
    key: template.key,
    name: template.name,
    categories: template.categories,
    icon: template.icon,
    description: template.description,
    maintainer: template.maintainer,
    previewScores: template.previewScores,
    evaluator: mapManagedEvaluatorForMcp(template.evaluator),
  };
}

export const [
  listManagedEvaluatorTemplatesTool,
  handleListManagedEvaluatorTemplates,
] = defineTool({
  name: "listEvaluatorTemplates",
  legacyNames: ["listManagedEvaluatorTemplates"],
  description: [
    "List the evaluator templates maintained by Langfuse and partners.",
    "LLM-as-a-judge and code definitions can be copied into createEvaluator.",
    `For decision-model templates, copy questions, convert each state entry into a variableMapping entry, and provide a modelConfig for ${DECISION_MODEL_CONNECTIONS_HINT}.`,
    "Call listLlmConnections to find valid modelConfig provider names and models.",
  ].join(" "),
  action: "evaluator:read",
  baseSchema: ListManagedEvaluatorTemplatesInput,
  inputSchema: ListManagedEvaluatorTemplatesInput,
  handler: (input, context) =>
    runMcpTool({
      spanName: "mcp.evaluator_templates.list_managed",
      context,
      attributes: {
        "mcp.evaluator_template_category": input.category,
        "mcp.evaluator_template_type": input.type,
      },
      fn: async () => {
        const catalog = managedEvaluatorTemplateService.list(input);
        return {
          schemaVersion: catalog.schemaVersion,
          categories: catalog.categories,
          templates: catalog.templates.map(mapManagedTemplateForMcp),
        };
      },
    }),
  annotations: { readOnlyHint: true },
});
