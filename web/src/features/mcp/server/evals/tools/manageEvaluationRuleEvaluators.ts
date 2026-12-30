import { defineTool } from "../../../core/define-tool";
import { runMcpTool } from "../../../core/run-mcp-tool";
import {
  createMcpRuleService,
  getRuleChangeableViaMcp,
  toStoredAssignments,
} from "../rule-service";
import {
  AttachEvaluatorToEvaluationRuleBaseSchema,
  DetachEvaluatorFromEvaluationRuleInputSchema,
  EvaluationRuleEvaluatorMutationResponseSchema,
} from "../rule-schema";

export const [
  attachEvaluatorToEvaluationRuleTool,
  handleAttachEvaluatorToEvaluationRule,
] = defineTool({
  name: "attachEvaluatorToRule",
  description: [
    "Attach a project evaluator to an evaluation rule using their stable IDs.",
    "For LLM-as-a-judge and decision-model evaluators, omit variableMapping to inherit the evaluator version's mapping or provide an override. Code evaluators must omit variableMapping.",
    "On trace rules, every mapped variable must read `threads`; override the mapping when the evaluator's default reads observation columns.",
  ].join(" "),
  action: "evaluationRule:CUD",
  baseSchema: AttachEvaluatorToEvaluationRuleBaseSchema,
  inputSchema: AttachEvaluatorToEvaluationRuleBaseSchema,
  handler: async (input, context) =>
    runMcpTool({
      spanName: "mcp.evaluation_rules.attach_evaluator",
      context,
      attributes: {
        "mcp.evaluation_rule_id": input.evaluationRuleId,
        "mcp.evaluator_id": input.evaluatorId,
      },
      fn: async () => {
        const [assignment] = toStoredAssignments([input]);
        const service = createMcpRuleService(context);
        await getRuleChangeableViaMcp(
          service,
          context.projectId,
          input.evaluationRuleId,
        );
        await service.attach({
          projectId: context.projectId,
          ruleId: input.evaluationRuleId,
          assignment: assignment!,
        });
        return EvaluationRuleEvaluatorMutationResponseSchema.parse({
          evaluationRuleId: input.evaluationRuleId,
          evaluatorId: input.evaluatorId,
        });
      },
    }),
  annotations: { destructiveHint: true },
});

export const [
  detachEvaluatorFromEvaluationRuleTool,
  handleDetachEvaluatorFromEvaluationRule,
] = defineTool({
  name: "detachEvaluatorFromRule",
  description:
    "Detach a project evaluator from an evaluation rule using their stable IDs.",
  action: "evaluationRule:CUD",
  baseSchema: DetachEvaluatorFromEvaluationRuleInputSchema,
  inputSchema: DetachEvaluatorFromEvaluationRuleInputSchema,
  handler: async (input, context) =>
    runMcpTool({
      spanName: "mcp.evaluation_rules.detach_evaluator",
      context,
      attributes: {
        "mcp.evaluation_rule_id": input.evaluationRuleId,
        "mcp.evaluator_id": input.evaluatorId,
      },
      fn: async () => {
        const service = createMcpRuleService(context);
        await getRuleChangeableViaMcp(
          service,
          context.projectId,
          input.evaluationRuleId,
        );
        await service.detach({
          projectId: context.projectId,
          ruleId: input.evaluationRuleId,
          evaluatorId: input.evaluatorId,
        });
        return EvaluationRuleEvaluatorMutationResponseSchema.parse(input);
      },
    }),
  annotations: { destructiveHint: true },
});
