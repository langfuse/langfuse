import {
  EvalTargetObject,
  ForbiddenError,
  TopicsTargetObject,
} from "@langfuse/shared";
import { env } from "@/src/env.mjs";
import { defineTool } from "../../../core/define-tool";
import { runMcpTool } from "../../../core/run-mcp-tool";
import {
  CreateEvaluationRuleBaseSchema,
  CreateEvaluationRuleInputSchema,
} from "../rule-schema";
import {
  createMcpRuleService,
  toMcpEvaluationRule,
  toStoredAssignments,
} from "../rule-service";

export const [createEvaluationRuleTool, handleCreateEvaluationRule] =
  defineTool({
    name: "createEvaluationRule",
    description: [
      "Create an evaluation rule with one or more evaluator assignments.",
      "Set `target` to `observation` (default) to score individual observations, or `trace` to score each matching trace once on its messages.",
      "Each assignment references a project evaluator by stable ID. LLM-as-a-judge and decision-model assignments may override their variable mapping; code evaluator assignments must omit it.",
      "Trace rules support LLM-as-a-judge, decision-model, and code evaluators, and every mapped variable must read `threads`.",
    ].join(" "),
    action: "evaluationRule:CUD",
    baseSchema: CreateEvaluationRuleBaseSchema,
    inputSchema: CreateEvaluationRuleInputSchema,
    handler: async (input, context) =>
      runMcpTool({
        spanName: "mcp.evaluation_rules.create",
        context,
        attributes: {
          "mcp.evaluation_rule_name": input.name,
          "mcp.evaluation_rule_target": input.target ?? "observation",
          "mcp.evaluation_rule_evaluator_count":
            input.evaluatorAssignments.length,
        },
        fn: async (span) => {
          if (
            input.target === "trace" &&
            env.LANGFUSE_MIGRATION_V4_WRITE_MODE === "legacy"
          ) {
            throw new ForbiddenError(
              'Trace rules can\'t run on this deployment: it runs LANGFUSE_MIGRATION_V4_WRITE_MODE=legacy and does not write the events table they read. Set the write mode to dual or events_only, or create the rule with target "observation".',
            );
          }
          const service = createMcpRuleService(context);
          const rule = {
            projectId: context.projectId,
            name: input.name,
            enabled: input.enabled,
            sampling: input.sampling,
            filter: input.filter ?? [],
            evaluatorAssignments: toStoredAssignments(
              input.evaluatorAssignments,
            ),
          };
          const createdByUserId = context.userId ?? null;
          const evaluationRule =
            input.target === "trace"
              ? await service.createTraceTranscriptRule(
                  { ...rule, targetObject: TopicsTargetObject },
                  createdByUserId,
                )
              : await service.create(
                  { ...rule, targetObject: EvalTargetObject.EVENT },
                  createdByUserId,
                );
          span.setAttribute("mcp.evaluation_rule_id", evaluationRule.id);
          return toMcpEvaluationRule(evaluationRule);
        },
      }),
    annotations: { destructiveHint: true },
  });
