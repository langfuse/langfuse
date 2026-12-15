import { generateText, streamText, tool, type LanguageModel } from "ai";
import { z } from "zod";

import type { LlmApiKeys, Prisma, PrismaClient } from "../../db";
import { decrypt } from "../../encryption";
import { ForbiddenError } from "../../errors/ForbiddenError";
import { InvalidRequestError } from "../../errors/InvalidRequestError";
import {
  BedrockConfigSchema,
  LLMConnectionConfigSchema,
  OpenAIConfigSchema,
  type LLMConnectionConfig,
} from "../../interfaces/customLLMProviderConfigSchemas";
import { buildAiSdkModel } from "../../server/llm/ai-sdk/providers";
import { resolveAiSdkModelConfig } from "../../server/llm/ai-sdk/resolveAiSdkModelConfig";
import { createSecureLlmFetch } from "../../server/llm/secureLlmFetch";
import { LLMAdapter } from "../../server/llm/types";
import { decryptAndParseExtraHeaders } from "../../server/llm/utils";
import {
  HaloModelBlockReasonSchema,
  HaloModelParamsSchema,
  isHaloSupportedAdapter,
  type HaloModelBlockReason,
  type HaloModelParams,
  type HaloModelSource,
  type HaloReasoningStrategy,
  type InAppAgentAvailabilityDecision,
} from "../modelConfigTypes";
import {
  getInAppAgentModelConfig,
  isInAppAgentInstanceEnabled,
  LANGFUSE_AI_MODEL_UNCONFIGURED_MESSAGE,
  type InAppAgentModelConfig as InstanceInAppAgentModelConfig,
} from "./modelProvider";

export type HaloLlmApiKeyScopeFields = Pick<
  LlmApiKeys,
  "id" | "organizationId" | "projectId" | "provider" | "adapter"
>;

export type StoredInAppAgentModelConfigWithKey<
  TKey extends HaloLlmApiKeyScopeFields = LlmApiKeys,
> = {
  id: string;
  organizationId: string;
  projectId: string | null;
  llmApiKeyId: string | null;
  provider: string;
  adapter: string;
  model: string;
  smallModel: string | null;
  modelParams: unknown;
  blockedAt: Date | null;
  blockReason: string | null;
  blockMessage: string | null;
  llmApiKey: TKey | null;
};

export type HaloModelConfigScope =
  | { type: "organization"; organizationId: string }
  | { type: "project"; projectId: string; organizationId?: string };

export const IN_APP_AGENT_BLOCKED_DEFAULT_MESSAGE =
  "The LLM connection configured for Halo is unavailable. Update or clear the Halo model configuration in settings.";

/**
 * Org Halo defaults may select ONLY that org's own org-level LLM connections
 * (organizationId matches AND projectId is null). Project keys are never allowed.
 */
export function isLlmApiKeyAllowedForOrgHaloDefault(
  key: Pick<LlmApiKeys, "organizationId" | "projectId">,
  organizationId: string,
): boolean {
  return key.organizationId === organizationId && key.projectId === null;
}

/**
 * Project Halo configs may select ONLY that project's own project connection
 * OR its parent organization's org-level connection. Sibling project keys and
 * other organizations' keys are never allowed.
 */
export function isLlmApiKeyAllowedForProjectHaloConfig(
  key: Pick<LlmApiKeys, "organizationId" | "projectId">,
  params: { projectId: string; organizationId: string },
): boolean {
  if (key.projectId !== null) {
    return (
      key.projectId === params.projectId &&
      (key.organizationId === null ||
        key.organizationId === params.organizationId)
    );
  }

  return key.organizationId === params.organizationId;
}

function parseBlockReason(
  reason: string | null | undefined,
): HaloModelBlockReason {
  const parsed = HaloModelBlockReasonSchema.safeParse(reason);
  return parsed.success ? parsed.data : "LLM_CONNECTION_INACCESSIBLE";
}

export function parseHaloModelParams(raw: unknown): HaloModelParams {
  const parsed = HaloModelParamsSchema.safeParse(raw);
  return parsed.success ? parsed.data : {};
}

export function shouldDisableCloudInternalTracingForHaloSource(
  source: HaloModelSource,
): boolean {
  return source !== "instance";
}

export type EvaluateInAppAgentAvailabilityInput<
  TKey extends HaloLlmApiKeyScopeFields = HaloLlmApiKeyScopeFields,
> = {
  instanceEnabled: boolean;
  instanceModel: InstanceInAppAgentModelConfig | undefined;
  organizationId: string;
  projectId: string;
  aiFeaturesEnabled: boolean;
  projectConfig: StoredInAppAgentModelConfigWithKey<TKey> | null;
  organizationConfig: StoredInAppAgentModelConfigWithKey<TKey> | null;
};

/**
 * Single canonical Halo availability decision function.
 *
 * Precedence:
 * 1. Global instance enablement (`LANGFUSE_IN_APP_AGENT_ENABLED`)
 * 2. Project override row (fail closed if blocked/deleted/out-of-scope;
 *    when valid, AVAILABLE regardless of `organization.aiFeaturesEnabled`)
 * 3. Organization default row (fail closed if blocked/deleted/out-of-scope;
 *    when valid, AVAILABLE regardless of `organization.aiFeaturesEnabled`)
 * 4. Managed / instance model fallback (requires `organization.aiFeaturesEnabled`
 *    AND configured `LANGFUSE_AI_*` instance model)
 */
function resolveBlockReason(
  storedReason: string | null | undefined,
  isDeleted: boolean,
): HaloModelBlockReason {
  if (storedReason) {
    return parseBlockReason(storedReason);
  }
  return isDeleted ? "LLM_CONNECTION_DELETED" : "LLM_CONNECTION_INACCESSIBLE";
}

function resolveProjectBlockMessage(params: {
  storedMessage: string | null | undefined;
  provider: string;
  adapter: string;
  keyAdapter?: string | null;
  isDeleted: boolean;
  isInScope: boolean;
}): string {
  if (params.storedMessage) {
    return params.storedMessage;
  }
  if (params.isDeleted) {
    return `The LLM connection "${params.provider}" configured for this project was deleted. Select a new LLM connection or remove the project override.`;
  }
  if (!params.isInScope) {
    return `The LLM connection "${params.provider}" is not accessible to this project. Select a project or organization LLM connection or remove the project override.`;
  }
  return `The LLM connection "${params.provider}" uses an adapter (${params.keyAdapter ?? params.adapter}) that is not supported by Halo.`;
}

function resolveOrganizationBlockMessage(params: {
  storedMessage: string | null | undefined;
  provider: string;
  adapter: string;
  keyAdapter?: string | null;
  isDeleted: boolean;
  isInScope: boolean;
}): string {
  if (params.storedMessage) {
    return params.storedMessage;
  }
  if (params.isDeleted) {
    return `The organization default LLM connection "${params.provider}" for Halo was deleted. Select a new organization LLM connection or clear the organization default.`;
  }
  if (!params.isInScope) {
    return `The organization default LLM connection "${params.provider}" is not an organization-level connection for this organization.`;
  }
  return `The organization default LLM connection "${params.provider}" uses an adapter (${params.keyAdapter ?? params.adapter}) that is not supported by Halo.`;
}

export function evaluateInAppAgentAvailabilityFromData<
  TKey extends HaloLlmApiKeyScopeFields = HaloLlmApiKeyScopeFields,
>(
  input: EvaluateInAppAgentAvailabilityInput<TKey>,
): InAppAgentAvailabilityDecision {
  const instanceModelConfigured = Boolean(input.instanceModel);

  if (!input.instanceEnabled) {
    return {
      available: false,
      reason: "instance_disabled",
      blockedScope: null,
      blockReason: null,
      blockMessage: null,
      provider: null,
      model: null,
      aiFeaturesEnabled: input.aiFeaturesEnabled,
      instanceModelConfigured,
    };
  }

  if (input.projectConfig) {
    const config = input.projectConfig;
    const key = config.llmApiKey;
    const isDeleted = !config.llmApiKeyId || !key;
    const isBlocked = Boolean(config.blockedAt);
    const isInScope =
      key != null &&
      isLlmApiKeyAllowedForProjectHaloConfig(key, {
        projectId: input.projectId,
        organizationId: input.organizationId,
      });
    const isAdapterSupported =
      key != null && isHaloSupportedAdapter(key.adapter);

    if (isBlocked || isDeleted || !isInScope || !isAdapterSupported) {
      const blockReason = resolveBlockReason(config.blockReason, isDeleted);
      const blockMessage = resolveProjectBlockMessage({
        storedMessage: config.blockMessage,
        provider: config.provider,
        adapter: config.adapter,
        keyAdapter: key?.adapter,
        isDeleted,
        isInScope,
      });

      return {
        available: false,
        reason: "project_config_blocked",
        blockedScope: "project",
        blockReason,
        blockMessage,
        provider: config.provider,
        model: config.model,
        aiFeaturesEnabled: input.aiFeaturesEnabled,
        instanceModelConfigured,
      };
    }

    const connectionScope = key.projectId ? "project" : "organization";
    return {
      available: true,
      source:
        connectionScope === "project"
          ? "project_connection"
          : "organization_connection",
      model: config.model,
      smallModel: config.smallModel,
      provider: key.provider,
      adapter: key.adapter,
      llmApiKeyId: key.id,
      connectionScope,
      configScope: "project",
      aiFeaturesEnabled: input.aiFeaturesEnabled,
      instanceModelConfigured,
    };
  }

  if (input.organizationConfig) {
    const config = input.organizationConfig;
    const key = config.llmApiKey;
    const isDeleted = !config.llmApiKeyId || !key;
    const isBlocked = Boolean(config.blockedAt);
    const isInScope =
      key != null &&
      isLlmApiKeyAllowedForOrgHaloDefault(key, input.organizationId);
    const isAdapterSupported =
      key != null && isHaloSupportedAdapter(key.adapter);

    if (isBlocked || isDeleted || !isInScope || !isAdapterSupported) {
      const blockReason = resolveBlockReason(config.blockReason, isDeleted);
      const blockMessage = resolveOrganizationBlockMessage({
        storedMessage: config.blockMessage,
        provider: config.provider,
        adapter: config.adapter,
        keyAdapter: key?.adapter,
        isDeleted,
        isInScope,
      });

      return {
        available: false,
        reason: "organization_config_blocked",
        blockedScope: "organization",
        blockReason,
        blockMessage,
        provider: config.provider,
        model: config.model,
        aiFeaturesEnabled: input.aiFeaturesEnabled,
        instanceModelConfigured,
      };
    }

    return {
      available: true,
      source: "organization_connection",
      model: config.model,
      smallModel: config.smallModel,
      provider: key.provider,
      adapter: key.adapter,
      llmApiKeyId: key.id,
      connectionScope: "organization",
      configScope: "organization",
      aiFeaturesEnabled: input.aiFeaturesEnabled,
      instanceModelConfigured,
    };
  }

  if (!input.aiFeaturesEnabled) {
    return {
      available: false,
      reason: "ai_features_disabled",
      blockedScope: null,
      blockReason: null,
      blockMessage: null,
      provider: null,
      model: null,
      aiFeaturesEnabled: false,
      instanceModelConfigured,
    };
  }

  if (!input.instanceModel) {
    return {
      available: false,
      reason: "instance_model_unconfigured",
      blockedScope: null,
      blockReason: null,
      blockMessage: LANGFUSE_AI_MODEL_UNCONFIGURED_MESSAGE,
      provider: null,
      model: null,
      aiFeaturesEnabled: true,
      instanceModelConfigured: false,
    };
  }

  return {
    available: true,
    source: "instance",
    model: input.instanceModel.modelId,
    smallModel: input.instanceModel.titleModelId,
    provider: input.instanceModel.provider,
    adapter: input.instanceModel.provider,
    llmApiKeyId: null,
    connectionScope: null,
    configScope: null,
    aiFeaturesEnabled: true,
    instanceModelConfigured: true,
  };
}

export function getInAppAgentUnavailableErrorMessage(
  decision: Extract<InAppAgentAvailabilityDecision, { available: false }>,
): string {
  switch (decision.reason) {
    case "instance_disabled":
      return "In-app agent is disabled on this instance.";
    case "project_config_blocked":
    case "organization_config_blocked":
      return decision.blockMessage ?? IN_APP_AGENT_BLOCKED_DEFAULT_MESSAGE;
    case "instance_model_unconfigured":
      return (
        decision.blockMessage ??
        "Halo has no model configured. Configure an LLM connection for Halo in settings or set instance LANGFUSE_AI_* variables."
      );
    case "ai_features_disabled":
      return "Halo is disabled for this organization. Enable AI features in organization settings or configure a Halo LLM connection.";
  }
}

export type ResolvedInAppAgentRuntimeModel =
  | {
      ok: true;
      kind: "byok";
      source: "organization_connection" | "project_connection";
      configScope: "organization" | "project";
      connectionScope: "organization" | "project";
      organizationId: string;
      projectId: string;
      llmApiKeyId: string;
      provider: string;
      adapter: LLMAdapter;
      model: string;
      smallModel: string | null;
      modelParams: HaloModelParams;
      llmApiKey: LlmApiKeys;
      availability: Extract<
        InAppAgentAvailabilityDecision,
        { available: true }
      >;
    }
  | {
      ok: true;
      kind: "instance";
      source: "instance";
      organizationId: string;
      projectId: string;
      instanceConfig: InstanceInAppAgentModelConfig;
      availability: Extract<
        InAppAgentAvailabilityDecision,
        { available: true }
      >;
    }
  | {
      ok: false;
      availability: Extract<
        InAppAgentAvailabilityDecision,
        { available: false }
      >;
    };

async function loadProjectHaloContext(
  db: PrismaClient | Prisma.TransactionClient,
  projectId: string,
) {
  const project = await db.project.findFirst({
    where: {
      id: projectId,
      deletedAt: null,
    },
    select: {
      id: true,
      orgId: true,
      organization: {
        select: {
          id: true,
          aiFeaturesEnabled: true,
        },
      },
    },
  });

  if (!project) {
    return null;
  }

  const [projectConfig, organizationConfig] = await Promise.all([
    db.inAppAgentModelConfig.findUnique({
      where: { projectId: project.id },
      include: { llmApiKey: true },
    }),
    db.inAppAgentModelConfig.findFirst({
      where: {
        organizationId: project.orgId,
        projectId: null,
      },
      include: { llmApiKey: true },
    }),
  ]);

  return {
    project,
    projectConfig,
    organizationConfig,
  };
}

export async function resolveInAppAgentRuntimeModelForProject(params: {
  prisma: PrismaClient | Prisma.TransactionClient;
  projectId: string;
  organizationId?: string;
}): Promise<ResolvedInAppAgentRuntimeModel> {
  const instanceModel = getInAppAgentModelConfig();
  const instanceEnabled = isInAppAgentInstanceEnabled();

  if (!instanceEnabled) {
    return {
      ok: false,
      availability: {
        available: false,
        reason: "instance_disabled",
        blockedScope: null,
        blockReason: null,
        blockMessage: null,
        provider: null,
        model: null,
        aiFeaturesEnabled: false,
        instanceModelConfigured: Boolean(instanceModel),
      },
    };
  }

  const context = await loadProjectHaloContext(params.prisma, params.projectId);
  if (
    !context ||
    (params.organizationId && context.project.orgId !== params.organizationId)
  ) {
    return {
      ok: false,
      availability: {
        available: false,
        reason: "ai_features_disabled",
        blockedScope: null,
        blockReason: null,
        blockMessage: "Project not found.",
        provider: null,
        model: null,
        aiFeaturesEnabled: false,
        instanceModelConfigured: Boolean(instanceModel),
      },
    };
  }

  const decision = evaluateInAppAgentAvailabilityFromData({
    instanceEnabled,
    instanceModel,
    organizationId: context.project.orgId,
    projectId: context.project.id,
    aiFeaturesEnabled: context.project.organization.aiFeaturesEnabled,
    projectConfig: context.projectConfig,
    organizationConfig: context.organizationConfig,
  });

  if (!decision.available) {
    return { ok: false, availability: decision };
  }

  if (decision.source === "instance") {
    if (!instanceModel) {
      return {
        ok: false,
        availability: {
          available: false,
          reason: "instance_model_unconfigured",
          blockedScope: null,
          blockReason: null,
          blockMessage: LANGFUSE_AI_MODEL_UNCONFIGURED_MESSAGE,
          provider: null,
          model: null,
          aiFeaturesEnabled: context.project.organization.aiFeaturesEnabled,
          instanceModelConfigured: false,
        },
      };
    }

    return {
      ok: true,
      kind: "instance",
      source: "instance",
      organizationId: context.project.orgId,
      projectId: context.project.id,
      instanceConfig: instanceModel,
      availability: decision,
    };
  }

  const activeConfig =
    decision.configScope === "project"
      ? context.projectConfig
      : context.organizationConfig;

  if (!activeConfig?.llmApiKey) {
    return {
      ok: false,
      availability: {
        available: false,
        reason:
          decision.configScope === "project"
            ? "project_config_blocked"
            : "organization_config_blocked",
        blockedScope: decision.configScope,
        blockReason: "LLM_CONNECTION_DELETED",
        blockMessage: IN_APP_AGENT_BLOCKED_DEFAULT_MESSAGE,
        provider: decision.provider,
        model: decision.model,
        aiFeaturesEnabled: decision.aiFeaturesEnabled,
        instanceModelConfigured: decision.instanceModelConfigured,
      },
    };
  }

  return {
    ok: true,
    kind: "byok",
    source: decision.source,
    configScope: decision.configScope ?? "organization",
    connectionScope: decision.connectionScope ?? "organization",
    organizationId: context.project.orgId,
    projectId: context.project.id,
    llmApiKeyId: activeConfig.llmApiKey.id,
    provider: activeConfig.llmApiKey.provider,
    adapter: activeConfig.llmApiKey.adapter as LLMAdapter,
    model: activeConfig.model,
    smallModel: activeConfig.smallModel,
    modelParams: parseHaloModelParams(activeConfig.modelParams),
    llmApiKey: activeConfig.llmApiKey,
    availability: decision,
  };
}

export async function evaluateInAppAgentAvailabilityForProject(params: {
  prisma: PrismaClient | Prisma.TransactionClient;
  projectId: string;
  organizationId?: string;
}): Promise<InAppAgentAvailabilityDecision> {
  const resolved = await resolveInAppAgentRuntimeModelForProject(params);
  return resolved.availability;
}

/**
 * Validates that an LLM connection exists, has a Halo-supported adapter, and is
 * strictly within the allowed scope BEFORE any test probe or DB write.
 */
export async function validateHaloConnectionForScope(params: {
  prisma: PrismaClient | Prisma.TransactionClient;
  scope: HaloModelConfigScope;
  llmApiKeyId: string;
}): Promise<{
  key: LlmApiKeys;
  organizationId: string;
  connectionScope: "organization" | "project";
}> {
  let organizationId: string;
  if (params.scope.type === "organization") {
    organizationId = params.scope.organizationId;
  } else {
    const project = await params.prisma.project.findFirst({
      where: {
        id: params.scope.projectId,
        deletedAt: null,
        ...(params.scope.organizationId
          ? { orgId: params.scope.organizationId }
          : {}),
      },
      select: { id: true, orgId: true },
    });
    if (!project) {
      throw new ForbiddenError("Project not found.");
    }
    organizationId = project.orgId;
  }

  const key = await params.prisma.llmApiKeys.findUnique({
    where: { id: params.llmApiKeyId },
  });

  if (!key) {
    throw new ForbiddenError(
      params.scope.type === "organization"
        ? "Organization Halo defaults may only use organization-level LLM connections belonging to this organization."
        : "Project Halo overrides may only use this project's LLM connections or its parent organization's LLM connections.",
    );
  }

  if (params.scope.type === "organization") {
    if (!isLlmApiKeyAllowedForOrgHaloDefault(key, organizationId)) {
      throw new ForbiddenError(
        "Organization Halo defaults may only use organization-level LLM connections belonging to this organization.",
      );
    }
  } else {
    if (
      !isLlmApiKeyAllowedForProjectHaloConfig(key, {
        projectId: params.scope.projectId,
        organizationId,
      })
    ) {
      throw new ForbiddenError(
        "Project Halo overrides may only use this project's LLM connections or its parent organization's LLM connections.",
      );
    }
  }

  if (!isHaloSupportedAdapter(key.adapter)) {
    throw new InvalidRequestError(
      `LLM connection adapter "${key.adapter}" is not supported for Halo.`,
    );
  }

  return {
    key,
    organizationId,
    connectionScope: key.projectId ? "project" : "organization",
  };
}

/**
 * Marks all Halo model configs pointing to a deleted LLM connection as blocked
 * (fail closed). Never silently rebinds or deletes the config row.
 */
export async function handleInAppAgentLlmApiKeyDeletion(
  tx: Prisma.TransactionClient,
  params: {
    llmApiKeyId: string;
    provider: string;
  },
): Promise<{ blockedCount: number }> {
  const result = await tx.inAppAgentModelConfig.updateMany({
    where: { llmApiKeyId: params.llmApiKeyId },
    data: {
      llmApiKeyId: null,
      blockedAt: new Date(),
      blockReason: "LLM_CONNECTION_DELETED",
      blockMessage: `The LLM connection "${params.provider}" configured for Halo was deleted. Select a new LLM connection or clear the Halo model configuration.`,
    },
  });

  return { blockedCount: result.count };
}

/**
 * Reconciles a project's Halo model override after the project is transferred
 * to another organization. Project-owned connections remain valid; connections
 * owned by the source organization are unlinked and marked blocked (fail closed).
 */
export async function reconcileInAppAgentModelConfigForProjectTransfer(
  tx: Prisma.TransactionClient,
  params: {
    projectId: string;
    targetOrganizationId: string;
  },
): Promise<{ status: "none" | "kept" | "blocked" }> {
  const config = await tx.inAppAgentModelConfig.findUnique({
    where: { projectId: params.projectId },
    include: { llmApiKey: true },
  });

  if (!config) {
    return { status: "none" };
  }

  if (config.organizationId !== params.targetOrganizationId) {
    await tx.inAppAgentModelConfig.update({
      where: { id: config.id },
      data: { organizationId: params.targetOrganizationId },
    });
  }

  if (!config.llmApiKey) {
    return { status: "blocked" };
  }

  if (
    isLlmApiKeyAllowedForProjectHaloConfig(config.llmApiKey, {
      projectId: params.projectId,
      organizationId: params.targetOrganizationId,
    })
  ) {
    return { status: "kept" };
  }

  await tx.inAppAgentModelConfig.update({
    where: { id: config.id },
    data: {
      llmApiKeyId: null,
      blockedAt: new Date(),
      blockReason: "LLM_CONNECTION_INACCESSIBLE",
      blockMessage: `The organization LLM connection "${config.provider}" is not available after transferring this project. Select a new LLM connection or remove the project override.`,
    },
  });

  return { status: "blocked" };
}

function extractSecretsToRedact(
  apiKey: string,
  extraHeaders?: Record<string, string>,
): string[] {
  const secrets = new Set<string>();
  const addSecret = (value: unknown) => {
    if (typeof value === "string" && value.trim().length >= 6) {
      secrets.add(value.trim());
    }
  };

  addSecret(apiKey);
  try {
    const parsed = JSON.parse(apiKey);
    if (parsed && typeof parsed === "object") {
      for (const value of Object.values(parsed as Record<string, unknown>)) {
        addSecret(value);
      }
    }
  } catch {
    // Plain string key
  }

  if (extraHeaders) {
    for (const value of Object.values(extraHeaders)) {
      addSecret(value);
    }
  }

  return Array.from(secrets);
}

export function redactHaloModelError(
  message: string,
  secrets: string[] = [],
): string {
  let sanitized = message;

  for (const secret of secrets) {
    if (secret.length >= 6) {
      sanitized = sanitized.split(secret).join("[REDACTED]");
    }
  }

  sanitized = sanitized
    .replace(/(Bearer\s+)[A-Za-z0-9._~+/=-]{8,}/gi, "$1[REDACTED]")
    .replace(
      /((?:x-api-key|api-key|x-goog-api-key|authorization)\s*[:=]\s*)[^\s,;'"}\]]+/gi,
      "$1[REDACTED]",
    )
    .replace(/([?&]key=)[^&\s'"]+/gi, "$1[REDACTED]");

  return sanitized;
}

export function isBedrockAnthropicCustomModel(
  modelId: string,
  config?: LLMConnectionConfig | null,
): boolean {
  const parsed = BedrockConfigSchema.safeParse(config);
  if (!parsed.success) {
    return false;
  }
  return parsed.data.customModelConfig?.[modelId]?.modelFamily === "anthropic";
}

export function inferDefaultHaloReasoningStrategy(params: {
  adapter: LLMAdapter;
  modelId: string;
  config?: LLMConnectionConfig | null;
}): HaloReasoningStrategy {
  const { adapter, modelId, config } = params;
  const lower = modelId.toLowerCase();

  if (adapter === LLMAdapter.OpenAI) {
    const openAIConfig = OpenAIConfigSchema.safeParse(config ?? {});
    if (openAIConfig.success && openAIConfig.data.useResponsesApi) {
      return "responses_auto";
    }
    return "none";
  }

  const isClaude =
    adapter === LLMAdapter.Anthropic ||
    (adapter === LLMAdapter.Bedrock &&
      (lower.includes("claude") ||
        isBedrockAnthropicCustomModel(modelId, config))) ||
    (adapter === LLMAdapter.VertexAI && lower.includes("claude"));

  if (isClaude) {
    if (
      /claude-(?:opus|sonnet)-(?:4(?:-[5-9]|\.[5-9])|[5-9])/.test(lower) ||
      /claude-4(?:-[5-9]|\.[5-9])/.test(lower)
    ) {
      return "adaptive";
    }
    return "none";
  }

  return "none";
}

export type HaloByokProviderOptions =
  | {
      openai: {
        reasoningSummary: "auto";
      };
    }
  | {
      anthropic:
        | {
            thinking: { type: "adaptive" };
            effort: "medium";
          }
        | {
            effort: "medium";
          };
    }
  | {
      bedrock: {
        reasoningConfig:
          | { type: "adaptive"; maxReasoningEffort: "medium" }
          | { type: "enabled"; budgetTokens: number };
      };
    };

export function getHaloByokProviderOptions(params: {
  adapter: LLMAdapter;
  reasoningStrategy: HaloReasoningStrategy;
  config?: LLMConnectionConfig | null;
}): HaloByokProviderOptions | undefined {
  const { adapter, reasoningStrategy } = params;
  if (reasoningStrategy === "none") {
    return undefined;
  }

  if (adapter === LLMAdapter.OpenAI && reasoningStrategy === "responses_auto") {
    return {
      openai: {
        reasoningSummary: "auto",
      },
    };
  }

  if (adapter === LLMAdapter.Anthropic) {
    if (reasoningStrategy === "adaptive") {
      return {
        anthropic: {
          thinking: { type: "adaptive" },
          effort: "medium",
        },
      };
    }
    if (reasoningStrategy === "effort_medium") {
      return {
        anthropic: {
          effort: "medium",
        },
      };
    }
  }

  if (adapter === LLMAdapter.Bedrock) {
    if (reasoningStrategy === "adaptive") {
      return {
        bedrock: {
          reasoningConfig: { type: "adaptive", maxReasoningEffort: "medium" },
        },
      };
    }
    if (reasoningStrategy === "effort_medium") {
      return {
        bedrock: {
          reasoningConfig: { type: "enabled", budgetTokens: 2048 },
        },
      };
    }
  }

  if (adapter === LLMAdapter.VertexAI && reasoningStrategy === "adaptive") {
    return {
      anthropic: {
        thinking: { type: "adaptive" },
        effort: "medium",
      },
    };
  }

  return undefined;
}

export async function buildHaloByokAiSdkLanguageModel(params: {
  llmApiKey: LlmApiKeys;
  modelId: string;
  organizationId: string;
  projectId?: string;
}): Promise<{
  model: LanguageModel;
  adapter: LLMAdapter;
  connectionConfig: LLMConnectionConfig | null;
  useResponsesApi: boolean;
  secretsToRedact: string[];
}> {
  const adapter = params.llmApiKey.adapter as LLMAdapter;
  if (!isHaloSupportedAdapter(adapter)) {
    throw new InvalidRequestError(
      `LLM connection adapter "${adapter}" is not supported for Halo.`,
    );
  }

  const apiKey = decrypt(params.llmApiKey.secretKey);
  const extraHeaders = decryptAndParseExtraHeaders(
    params.llmApiKey.extraHeaders,
  );
  const parsedConfig = params.llmApiKey.config
    ? LLMConnectionConfigSchema.parse(params.llmApiKey.config)
    : null;

  const modelConfig = resolveAiSdkModelConfig({
    model: { adapter, id: params.modelId },
    connectionConfig: parsedConfig,
    baseURL: params.llmApiKey.baseURL,
    credentialSource: "user",
  });

  const model = await buildAiSdkModel({
    projectId: params.llmApiKey.projectId ?? undefined,
    organizationId: params.llmApiKey.projectId
      ? undefined
      : (params.llmApiKey.organizationId ?? params.organizationId),
    externalId: params.llmApiKey.externalId,
    model: { adapter, id: params.modelId },
    modelConfig,
    apiKey,
    baseURL: params.llmApiKey.baseURL,
    extraHeaders,
    config: parsedConfig,
    credentialSource: "user",
    createFetch: (logContext, additionalSensitiveHeaders) =>
      createSecureLlmFetch({ logContext, additionalSensitiveHeaders }),
  });

  const secretsToRedact = extractSecretsToRedact(apiKey, extraHeaders);

  return {
    model,
    adapter,
    connectionConfig: parsedConfig,
    useResponsesApi: modelConfig.openAIApiMode === "responses",
    secretsToRedact,
  };
}

const HALO_PROBE_TIMEOUT_MS = 30_000;

async function runPrimaryHaloProbe(params: {
  model: LanguageModel;
  adapter: LLMAdapter;
  reasoningStrategy: HaloReasoningStrategy;
  config: LLMConnectionConfig | null;
}) {
  const providerOptions = getHaloByokProviderOptions({
    adapter: params.adapter,
    reasoningStrategy: params.reasoningStrategy,
    config: params.config,
  });

  const result = streamText({
    model: params.model,
    prompt: "Reply with the word ok.",
    maxOutputTokens: 64,
    abortSignal: AbortSignal.timeout(HALO_PROBE_TIMEOUT_MS),
    tools: {
      healthCheck: tool({
        description: "No-op tool verifying tool-calling schema support.",
        inputSchema: z.object({
          status: z.string(),
        }),
      }),
    },
    ...(providerOptions ? { providerOptions: providerOptions as never } : {}),
  });

  let sawChunk = false;
  for await (const chunk of result.stream) {
    if (chunk.type === "error") {
      throw chunk.error instanceof Error
        ? chunk.error
        : new Error(String(chunk.error));
    }
    if (
      chunk.type === "text-delta" ||
      chunk.type === "tool-call" ||
      chunk.type === "finish"
    ) {
      sawChunk = true;
    }
  }

  if (!sawChunk) {
    throw new Error("The model stream ended without returning any output.");
  }
}

export async function testHaloModelConnection(params: {
  prisma: PrismaClient | Prisma.TransactionClient;
  scope: HaloModelConfigScope;
  llmApiKeyId: string;
  model: string;
  smallModel?: string | null;
}): Promise<{
  ok: true;
  provider: string;
  adapter: LLMAdapter;
  modelParams: HaloModelParams;
}> {
  const { key, organizationId } = await validateHaloConnectionForScope({
    prisma: params.prisma,
    scope: params.scope,
    llmApiKeyId: params.llmApiKeyId,
  });

  const primary = await buildHaloByokAiSdkLanguageModel({
    llmApiKey: key,
    modelId: params.model,
    organizationId,
    projectId:
      params.scope.type === "project" ? params.scope.projectId : undefined,
  });

  const initialStrategy = inferDefaultHaloReasoningStrategy({
    adapter: primary.adapter,
    modelId: params.model,
    config: primary.connectionConfig,
  });

  let effectiveStrategy: HaloReasoningStrategy = initialStrategy;

  try {
    await runPrimaryHaloProbe({
      model: primary.model,
      adapter: primary.adapter,
      reasoningStrategy: initialStrategy,
      config: primary.connectionConfig,
    });
  } catch (firstError) {
    if (initialStrategy !== "none") {
      try {
        await runPrimaryHaloProbe({
          model: primary.model,
          adapter: primary.adapter,
          reasoningStrategy: "none",
          config: primary.connectionConfig,
        });
        effectiveStrategy = "none";
      } catch (fallbackError) {
        const message =
          fallbackError instanceof Error
            ? fallbackError.message
            : String(fallbackError);
        throw new InvalidRequestError(
          `Halo model test failed: ${redactHaloModelError(message, primary.secretsToRedact)}`,
        );
      }
    } else {
      const message =
        firstError instanceof Error ? firstError.message : String(firstError);
      throw new InvalidRequestError(
        `Halo model test failed: ${redactHaloModelError(message, primary.secretsToRedact)}`,
      );
    }
  }

  const trimmedSmallModel = params.smallModel?.trim() || null;
  if (trimmedSmallModel && trimmedSmallModel !== params.model) {
    const small = await buildHaloByokAiSdkLanguageModel({
      llmApiKey: key,
      modelId: trimmedSmallModel,
      organizationId,
      projectId:
        params.scope.type === "project" ? params.scope.projectId : undefined,
    });

    try {
      await generateText({
        model: small.model,
        prompt: "Reply with the word ok.",
        maxOutputTokens: 32,
        abortSignal: AbortSignal.timeout(HALO_PROBE_TIMEOUT_MS),
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      throw new InvalidRequestError(
        `Halo small model test failed: ${redactHaloModelError(message, small.secretsToRedact)}`,
      );
    }
  }

  return {
    ok: true,
    provider: key.provider,
    adapter: primary.adapter,
    modelParams: { reasoningStrategy: effectiveStrategy },
  };
}
