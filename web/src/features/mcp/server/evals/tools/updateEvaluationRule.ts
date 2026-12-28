import { defineTool } from "../../../core/define-tool";
import { runMcpTool } from "../../../core/run-mcp-tool";
import {
  UpdateEvaluationRuleBaseSchema,
  UpdateEvaluationRuleInputSchema,
} from "../rule-schema";
import {
  assertRuleAssignmentsReplaceableViaMcp,
  createMcpRuleService,
  getRuleChangeableViaMcp,
  toMcpEvaluationRule,
  toStoredAssignments,
} from "../rule-service";

export const [updateEvaluationRuleTool, handleUpdateEvaluationRule] =
  defineTool({
    name: "updateEvaluationRule",
    description:
      "Update an evaluation rule, including replacing all evaluator assignments. A rule's target cannot be changed; on trace rules, every mapped variable must read `threads`.",
    action: "evaluationRule:CUD",
    baseSchema: UpdateEvaluationRuleBaseSchema,
    inputSchema: UpdateEvaluationRuleInputSchema,
    handler: async (input, context) =>
      runMcpTool({
        spanName: "mcp.evaluation_rules.update",
        context,
        attributes: { "mcp.evaluation_rule_id": input.evaluationRuleId },
        fn: async () => {
          const { evaluationRuleId, evaluatorAssignments, ...patch } = input;
          const service = createMcpRuleService(context);
          const current = await getRuleChangeableViaMcp(
            service,
            context.projectId,
            evaluationRuleId,
          );
          if (evaluatorAssignments !== undefined) {
            assertRuleAssignmentsReplaceableViaMcp(current);
          }
          const rule = await service.update({
            projectId: context.projectId,
            ruleId: evaluationRuleId,
            ...patch,
            ...(evaluatorAssignments === undefined
              ? {}
              : {
                  evaluatorMappings: toStoredAssignments(evaluatorAssignments),
                }),
          });
          return toMcpEvaluationRule(rule);
        },
      }),
    annotations: { destructiveHint: true },
  });
