import {
  EvalTemplateType,
  InvalidRequestError,
  jsonSchema,
  ZodModelConfig,
} from "@langfuse/shared";
import { prisma } from "@langfuse/shared/src/db";
import type { ApiAccessScope } from "@langfuse/shared/src/server";
import { auditLog } from "@/src/features/audit-logs/auditLog";
import { EVAL_TEMPLATE_AUDIT_LOG_RESOURCE_TYPE } from "@/src/features/evals/server/audit-log-resource-types";
import { EvaluatorService } from "@/src/features/evals/v2/server/evaluators/evaluatorService";
import {
  assertCompleteEvaluatorVariableMapping,
  extractEvaluatorPromptVariables,
} from "@/src/features/evals/v2/server/evaluators/evaluatorValidation";
import {
  encodeResourceCursor,
  type CreateEvaluatorBodyType,
  type EvaluatorDefinitionType,
  type ResourceCursorType,
  type UpdateEvaluatorBodyType,
} from "@/src/features/public-api/types/evaluation/evaluators";
import { PUBLIC_EVALUATOR_TYPE_LLM_AS_JUDGE } from "@/src/features/public-api/types/evaluation/publicEvalsContract";
import {
  isPublicApiEvaluatorType,
  PUBLIC_API_EVALUATOR_TYPES,
  toEvaluatorServiceDefinition,
  toPublicEvaluator,
  toPublicEvaluatorVersion,
  toRoundTrippedStoredMappingList,
} from "./evaluationAdapters";

type ServiceEvaluator = Awaited<ReturnType<EvaluatorService["get"]>>;
type ServiceEvaluatorVersion = ServiceEvaluator["versions"][number];
type ServiceEvaluatorDefinition = ReturnType<
  typeof toEvaluatorServiceDefinition
>;

async function getPublicApiEvaluator(
  service: EvaluatorService,
  projectId: string,
  evaluatorId: string,
) {
  const evaluator = await service.get(projectId, evaluatorId);
  if (!isPublicApiEvaluatorType(evaluator.type)) {
    throw new InvalidRequestError(
      "This evaluator type is experimental and not available through the public API",
    );
  }
  return evaluator;
}

function withCurrentLlmJudgeDefaults(
  definition: ServiceEvaluatorDefinition,
  input: EvaluatorDefinitionType,
  current: ServiceEvaluator,
): ServiceEvaluatorDefinition {
  const latestVersion = current.versions[0];
  if (
    definition.type !== EvalTemplateType.LLM_AS_JUDGE ||
    input.type !== PUBLIC_EVALUATOR_TYPE_LLM_AS_JUDGE ||
    current.type !== EvalTemplateType.LLM_AS_JUDGE ||
    !latestVersion
  ) {
    return definition;
  }
  return {
    ...definition,
    ...(input.modelConfig === undefined
      ? {
          provider: latestVersion.provider,
          model: latestVersion.model,
          modelParams: ZodModelConfig.nullable().parse(
            latestVersion.modelParams,
          ),
        }
      : {}),
    ...(input.variableMapping === undefined
      ? { variableMapping: writableStoredVariableMapping(latestVersion) }
      : {}),
  };
}

// The caller never sent the stored mapping, so a legacy one it cannot write
// back, even with aliased columns normalized, falls back to no default.
function writableStoredVariableMapping(version: ServiceEvaluatorVersion) {
  const stored = jsonSchema.nullable().parse(version.variableMapping);
  if (stored === null) return null;
  const promptVariables = extractEvaluatorPromptVariables(
    version.promptMessages ?? [],
  );
  const candidates = [stored, toRoundTrippedStoredMappingList(stored)];
  return (
    candidates.find(
      (variableMapping) =>
        variableMapping !== null &&
        isWritableVariableMapping(promptVariables, variableMapping),
    ) ?? null
  );
}

function isWritableVariableMapping(
  promptVariables: string[],
  variableMapping: unknown,
) {
  try {
    assertCompleteEvaluatorVariableMapping({
      promptVariables,
      variableMapping,
    });
    return true;
  } catch (error) {
    if (error instanceof InvalidRequestError) return false;
    throw error;
  }
}

function evaluatorService(auditScope: ApiAccessScope) {
  return new EvaluatorService(prisma, ({ action, evaluatorId, projectId }) =>
    auditLog({
      action,
      resourceType: EVAL_TEMPLATE_AUDIT_LOG_RESOURCE_TYPE,
      resourceId: evaluatorId,
      projectId,
      orgId: auditScope.orgId,
      apiKeyId: auditScope.apiKeyId,
    }),
  );
}

export async function listEvaluatorsForPublicApi(params: {
  projectId: string;
  limit: number;
  cursor?: ResourceCursorType;
  auditScope: ApiAccessScope;
}) {
  const result = await evaluatorService(params.auditScope).listCursor({
    projectId: params.projectId,
    limit: params.limit,
    types: PUBLIC_API_EVALUATOR_TYPES,
    includeTraceTranscriptAssignments: true,
    cursor: params.cursor
      ? {
          createdAt: new Date(params.cursor.lastCreatedAt),
          id: params.cursor.lastId,
        }
      : undefined,
  });
  return {
    data: result.evaluators.map(toPublicEvaluator),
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

export async function getEvaluatorForPublicApi(params: {
  projectId: string;
  evaluatorId: string;
  auditScope: ApiAccessScope;
}) {
  return toPublicEvaluator(
    await evaluatorService(params.auditScope).get(
      params.projectId,
      params.evaluatorId,
      { includeTraceTranscriptAssignments: true },
    ),
  );
}

export async function createEvaluatorForPublicApi(params: {
  projectId: string;
  input: CreateEvaluatorBodyType;
  auditScope: ApiAccessScope;
}) {
  return toPublicEvaluator(
    await evaluatorService(params.auditScope).create(
      {
        projectId: params.projectId,
        name: params.input.name,
        description: params.input.description ?? null,
        definition: toEvaluatorServiceDefinition(params.input),
      },
      null,
    ),
  );
}

export async function updateEvaluatorForPublicApi(params: {
  projectId: string;
  evaluatorId: string;
  input: UpdateEvaluatorBodyType;
  auditScope: ApiAccessScope;
}) {
  const service = evaluatorService(params.auditScope);
  const current = await getPublicApiEvaluator(
    service,
    params.projectId,
    params.evaluatorId,
  );
  const definition =
    "type" in params.input
      ? withCurrentLlmJudgeDefaults(
          toEvaluatorServiceDefinition(params.input),
          params.input,
          current,
        )
      : undefined;

  return toPublicEvaluator(
    await service.patch(
      {
        projectId: params.projectId,
        evaluatorId: params.evaluatorId,
        name: params.input.name,
        description: params.input.description,
        definition,
      },
      null,
      {
        ruleVisibility: { includeTraceTranscriptRules: true },
        includeTraceTranscriptAssignments: true,
      },
    ),
  );
}

export async function deleteEvaluatorForPublicApi(params: {
  projectId: string;
  evaluatorId: string;
  auditScope: ApiAccessScope;
}) {
  const service = evaluatorService(params.auditScope);
  await getPublicApiEvaluator(service, params.projectId, params.evaluatorId);
  await service.delete(params.projectId, params.evaluatorId);
  return { id: params.evaluatorId };
}

export async function listEvaluatorVersionsForPublicApi(params: {
  projectId: string;
  evaluatorId: string;
  limit: number;
  cursor?: { v: 1; version: number };
  auditScope: ApiAccessScope;
}) {
  const result = await evaluatorService(params.auditScope).listVersions({
    projectId: params.projectId,
    evaluatorId: params.evaluatorId,
    limit: params.limit,
    cursor: params.cursor,
  });
  return {
    data: result.data.map((version) =>
      toPublicEvaluatorVersion(version.evaluator.type, version),
    ),
    meta: result.nextCursor ? { cursor: result.nextCursor } : {},
  };
}
