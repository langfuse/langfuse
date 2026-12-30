import { auditLog } from "@/src/features/audit-logs/auditLog";
import { JOB_CONFIGURATION_AUDIT_LOG_RESOURCE_TYPE } from "@/src/features/evals/server/audit-log-resource-types";
import {
  assertRuleChangeableViaPublicApi,
  isPublicApiEvaluatorType,
  PUBLIC_API_RULE_VISIBILITY,
  toApiReadMappings,
  toPublicEvaluatorType,
  toPublicRuleTarget,
  toStoredMappingList,
} from "@/src/features/public-api/server/evaluation/evaluationAdapters";
import { RuleService } from "@/src/features/evals/v2/server/rules/ruleService";
import { InvalidRequestError } from "@langfuse/shared";
import { prisma } from "@langfuse/shared/src/db";
import type { z } from "zod";
import type { ServerContext } from "../../types";
import {
  EvaluationRuleResponseSchema,
  type EvaluationRuleAssignmentInput,
} from "./rule-schema";

export function createMcpRuleService(context: ServerContext) {
  return new RuleService(
    prisma,
    ({ action, ruleId }) =>
      auditLog({
        ctx: context.auth,
        input: {
          action,
          resourceType: JOB_CONFIGURATION_AUDIT_LOG_RESOURCE_TYPE,
          resourceId: ruleId,
          projectId: context.projectId,
          orgId: context.orgId,
        },
      }),
    PUBLIC_API_RULE_VISIBILITY,
  );
}

/** Public mapping contract in, stored mapping columns out. */
export function toStoredAssignments(
  assignments: EvaluationRuleAssignmentInput[],
) {
  return assignments.map((assignment) => ({
    evaluatorId: assignment.evaluatorId,
    variableMapping:
      assignment.variableMapping === undefined
        ? null
        : toStoredMappingList(assignment.variableMapping),
  }));
}

type StoredRule = Awaited<ReturnType<RuleService["get"]>>;

export async function getRuleChangeableViaMcp(
  service: RuleService,
  projectId: string,
  ruleId: string,
) {
  const rule = await service.get(projectId, ruleId);
  assertRuleChangeableViaPublicApi(rule);
  return rule;
}

export function assertRuleAssignmentsReplaceableViaMcp(rule: StoredRule) {
  const hidden = rule.assignments.filter(
    (assignment) => !isPublicApiEvaluatorType(assignment.evaluator.type),
  );
  if (hidden.length > 0) {
    throw new InvalidRequestError(
      "This rule uses internal evaluators that are not visible through MCP. Update its evaluator assignments in the Langfuse UI.",
    );
  }
}

export function toMcpEvaluationRule(
  rule: StoredRule,
): z.infer<typeof EvaluationRuleResponseSchema> {
  return EvaluationRuleResponseSchema.parse({
    id: rule.id,
    name: rule.name,
    target: toPublicRuleTarget(rule),
    enabled: rule.enabled,
    sampling: rule.sampling,
    filter: rule.filter,
    evaluators: rule.assignments
      .filter((assignment) =>
        isPublicApiEvaluatorType(assignment.evaluator.type),
      )
      .map((assignment) => ({
        evaluatorId: assignment.evaluator.id,
        evaluatorName: assignment.evaluator.name,
        evaluatorType: toPublicEvaluatorType(assignment.evaluator.type),
        variableMapping:
          assignment.variableMapping === null
            ? null
            : toApiReadMappings(assignment.variableMapping),
      })),
    createdAt: rule.createdAt,
    updatedAt: rule.updatedAt,
  });
}
