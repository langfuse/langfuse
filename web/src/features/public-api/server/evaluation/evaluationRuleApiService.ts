import {
  EvalTargetObject,
  ForbiddenError,
  InvalidRequestError,
} from "@langfuse/shared";
import { prisma } from "@langfuse/shared/src/db";
import type { ApiAccessScope } from "@langfuse/shared/src/server";
import { env } from "@/src/env.mjs";
import { auditLog } from "@/src/features/audit-logs/auditLog";
import { JOB_CONFIGURATION_AUDIT_LOG_RESOURCE_TYPE } from "@/src/features/evals/server/audit-log-resource-types";
import { RuleService } from "@/src/features/evals/v2/server/rules/ruleService";
import {
  type CreateEvaluationRuleBodyType,
  type UpdateEvaluationRuleBodyType,
} from "@/src/features/public-api/types/evaluation/evaluationRules";
import {
  encodeResourceCursor,
  type ResourceCursorType,
} from "@/src/features/public-api/types/evaluation/evaluators";
import type { PublicEvaluationRuleTargetType } from "@/src/features/public-api/types/evaluation/publicEvalsContract";
import {
  assertSessionEvalsAvailable,
  PUBLIC_API_RULE_VISIBILITY,
  toInternalAssignments,
  toInternalFilters,
  toPublicRule,
  toPublicRuleTarget,
  toRuleTargetObjects,
} from "./evaluationAdapters";

function ruleService(auditScope: ApiAccessScope) {
  return new RuleService(
    prisma,
    ({ action, ruleId, projectId }) =>
      auditLog({
        action,
        resourceType: JOB_CONFIGURATION_AUDIT_LOG_RESOURCE_TYPE,
        resourceId: ruleId,
        projectId,
        orgId: auditScope.orgId,
        apiKeyId: auditScope.apiKeyId,
      }),
    PUBLIC_API_RULE_VISIBILITY,
  );
}

export async function listEvaluationRulesForPublicApi(params: {
  projectId: string;
  limit: number;
  cursor?: ResourceCursorType;
  target?: PublicEvaluationRuleTargetType;
  auditScope: ApiAccessScope;
}) {
  const result = await ruleService(params.auditScope).listCursor({
    projectId: params.projectId,
    limit: params.limit,
    targetObjects: params.target
      ? toRuleTargetObjects(params.target)
      : undefined,
    cursor: params.cursor
      ? {
          createdAt: new Date(params.cursor.lastCreatedAt),
          id: params.cursor.lastId,
        }
      : undefined,
  });
  return {
    // Skipping leaves short pages; the cursor still comes from the stored rows.
    data: result.rules
      .filter((rule) => toPublicRuleTarget(rule) !== undefined)
      .map(toPublicRule),
    meta: result.nextCursor
      ? {
          cursor: encodeResourceCursor({
            v: 1,
            lastCreatedAt: result.nextCursor.createdAt.toISOString(),
            lastId: result.nextCursor.id,
          }),
        }
      : {},
  };
}

export async function getEvaluationRuleForPublicApi(params: {
  projectId: string;
  evaluationRuleId: string;
  auditScope: ApiAccessScope;
}) {
  return toPublicRule(
    await ruleService(params.auditScope).get(
      params.projectId,
      params.evaluationRuleId,
    ),
  );
}

// Trace rules accept experiment filters internally; the public API does not.
// `datasetId` must fail here, or the error shows its internal column name.
const TRANSCRIPT_RULE_UNSUPPORTED_FILTER_COLUMNS = new Set([
  "experimentId",
  "experimentName",
  "datasetId",
  "isExperimentItemRootSpan",
]);

function assertPublicTranscriptRuleFilters(
  target: "trace" | "session",
  filters: Array<{ column: string }>,
) {
  const unsupported = filters.find((filter) =>
    TRANSCRIPT_RULE_UNSUPPORTED_FILTER_COLUMNS.has(filter.column),
  );
  if (unsupported) {
    throw new InvalidRequestError(
      `Filter column "${unsupported.column}" is not supported on ${target} rules.`,
    );
  }
}

function assertTraceRulesAvailable() {
  if (env.LANGFUSE_MIGRATION_V4_WRITE_MODE === "legacy") {
    throw new ForbiddenError(
      "Trace rules can't run on this deployment: it runs LANGFUSE_MIGRATION_V4_WRITE_MODE=legacy and does not write the events table they read. Set the write mode to dual or events_only, or create an observation rule.",
    );
  }
}

function toInternalRuleInput(
  projectId: string,
  input: CreateEvaluationRuleBodyType,
) {
  return {
    projectId,
    name: input.name,
    enabled: input.enabled,
    sampling: input.sampling,
    filter: toInternalFilters(input.filter),
    evaluatorAssignments: toInternalAssignments(input.evaluatorAssignments),
  };
}

function createRuleForTarget(
  service: RuleService,
  projectId: string,
  input: CreateEvaluationRuleBodyType,
) {
  switch (input.target) {
    case "observation":
      return service.create(
        {
          ...toInternalRuleInput(projectId, input),
          targetObject: EvalTargetObject.EVENT,
        },
        null,
      );
    case "trace":
      assertTraceRulesAvailable();
      assertPublicTranscriptRuleFilters("trace", input.filter);
      return service.createTranscriptRule(
        {
          ...toInternalRuleInput(projectId, input),
          targetObject: EvalTargetObject.TRACE_TRANSCRIPT,
        },
        null,
      );
    case "session":
      assertSessionEvalsAvailable(projectId);
      assertPublicTranscriptRuleFilters("session", input.filter);
      return service.createTranscriptRule(
        {
          ...toInternalRuleInput(projectId, input),
          targetObject: EvalTargetObject.SESSION_TRANSCRIPT,
        },
        null,
      );
  }
}

export async function createEvaluationRuleForPublicApi(params: {
  projectId: string;
  input: CreateEvaluationRuleBodyType;
  auditScope: ApiAccessScope;
}) {
  return toPublicRule(
    await createRuleForTarget(
      ruleService(params.auditScope),
      params.projectId,
      params.input,
    ),
  );
}

export async function updateEvaluationRuleForPublicApi(params: {
  projectId: string;
  evaluationRuleId: string;
  input: UpdateEvaluationRuleBodyType;
  auditScope: ApiAccessScope;
}) {
  const service = ruleService(params.auditScope);
  const current = await service.get(params.projectId, params.evaluationRuleId);
  const target = toPublicRuleTarget(current);
  if (params.input.filter && (target === "trace" || target === "session")) {
    assertPublicTranscriptRuleFilters(target, params.input.filter);
  }
  return toPublicRule(
    await service.update({
      projectId: params.projectId,
      ruleId: params.evaluationRuleId,
      name: params.input.name,
      enabled: params.input.enabled,
      sampling: params.input.sampling,
      filter: params.input.filter
        ? toInternalFilters(params.input.filter)
        : undefined,
      evaluatorMappings: params.input.evaluatorAssignments
        ? toInternalAssignments(params.input.evaluatorAssignments)
        : undefined,
    }),
  );
}

export async function deleteEvaluationRuleForPublicApi(params: {
  projectId: string;
  evaluationRuleId: string;
  auditScope: ApiAccessScope;
}) {
  await ruleService(params.auditScope).delete(
    params.projectId,
    params.evaluationRuleId,
  );
  return { id: params.evaluationRuleId };
}
