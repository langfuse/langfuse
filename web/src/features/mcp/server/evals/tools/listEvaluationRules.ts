import { toRuleTargetObjects } from "@/src/features/public-api/server/evaluation/evaluationAdapters";
import { defineTool } from "../../../core/define-tool";
import { runMcpTool } from "../../../core/run-mcp-tool";
import {
  EvaluationRulesResponseSchema,
  ListEvaluationRulesBaseSchema,
  ListEvaluationRulesInputSchema,
} from "../rule-schema";
import { createMcpRuleService, toMcpEvaluationRule } from "../rule-service";

export const [listEvaluationRulesTool, handleListEvaluationRules] = defineTool({
  name: "listEvaluationRules",
  description:
    "List evaluation rules in the current Langfuse project, including all evaluator assignments. Each rule has a `target`: `observation` or `trace`, or `legacy_trace`/`legacy_dataset` for rules from the previous evaluation system. Filter by `target` to list one kind. Results are paginated.",
  action: "evaluationRule:read",
  baseSchema: ListEvaluationRulesBaseSchema,
  inputSchema: ListEvaluationRulesInputSchema,
  handler: async (input, context) =>
    runMcpTool({
      spanName: "mcp.evaluation_rules.list",
      context,
      attributes: {
        "mcp.pagination_page": input.page,
        "mcp.pagination_limit": input.limit,
      },
      fn: async () => {
        const { target, ...listInput } = input;
        const { rules, totalItems } = await createMcpRuleService(context).list({
          projectId: context.projectId,
          ...listInput,
          targetObjects:
            target === undefined ? undefined : toRuleTargetObjects(target),
        });
        return EvaluationRulesResponseSchema.parse({
          data: rules.map(toMcpEvaluationRule),
          meta: {
            page: input.page,
            limit: input.limit,
            totalItems,
            totalPages: Math.ceil(totalItems / input.limit),
          },
        });
      },
    }),
  annotations: { readOnlyHint: true },
});
