import { auditLog } from "@/src/features/audit-logs/auditLog";
import { EvaluatorService } from "@/src/features/evals/v2/server/evaluators/evaluatorService";
import type { RuleTargetObject } from "@/src/features/evals/v2/types/rules";
import { toPublicRuleTarget } from "@/src/features/public-api/server/evaluation/evaluationAdapters";
import { prisma } from "@langfuse/shared/src/db";
import type { ServerContext } from "../../types";

export function createMcpEvaluatorService(context: ServerContext) {
  return new EvaluatorService(prisma, ({ action, evaluatorId }) =>
    auditLog({
      action,
      resourceType: "evalTemplate",
      resourceId: evaluatorId,
      projectId: context.projectId,
      orgId: context.orgId,
      apiKeyId: context.apiKeyId,
    }),
  );
}

/** Names each referencing rule by its public `target` instead of the stored target object. */
export function toMcpEvaluator<
  T extends {
    assignments: Array<{
      evaluationRule: { id: string; targetObject: string };
    }>;
  },
>(evaluator: T, projectId: string) {
  return {
    ...evaluator,
    assignments: evaluator.assignments.map(
      ({ evaluationRule, ...assignment }) => ({
        ...assignment,
        evaluationRule: {
          id: evaluationRule.id,
          target: toPublicRuleTarget({
            id: evaluationRule.id,
            projectId,
            targetObject: evaluationRule.targetObject as RuleTargetObject,
          }),
        },
      }),
    ),
  };
}
