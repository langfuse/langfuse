import { describe, expect, it, vi } from "vitest";

import { LLMAdapter } from "../../server/llm/types";
import {
  evaluateInAppAgentAvailabilityFromData,
  handleInAppAgentLlmApiKeyDeletion,
  inferDefaultHaloReasoningStrategy,
  isLlmApiKeyAllowedForOrgHaloDefault,
  isLlmApiKeyAllowedForProjectHaloConfig,
  reconcileInAppAgentModelConfigForProjectTransfer,
  redactHaloModelError,
  shouldDisableCloudInternalTracingForHaloSource,
  validateHaloConnectionForScope,
  type HaloLlmApiKeyScopeFields,
  type StoredInAppAgentModelConfigWithKey,
} from "./modelConfig";
import type { Prisma, PrismaClient } from "../../db";

const INSTANCE_MODEL = {
  provider: "bedrock" as const,
  modelId: "eu.anthropic.claude-opus-5-5",
  titleModelId: "eu.anthropic.claude-haiku-5-5",
  region: "eu-west-1",
};

function makeKey(
  overrides: Partial<HaloLlmApiKeyScopeFields> = {},
): HaloLlmApiKeyScopeFields {
  return {
    id: "key-1",
    organizationId: "org-1",
    projectId: null,
    provider: "anthropic",
    adapter: LLMAdapter.Anthropic,
    ...overrides,
  };
}

function makeConfig(
  overrides: Partial<
    StoredInAppAgentModelConfigWithKey<HaloLlmApiKeyScopeFields>
  > = {},
): StoredInAppAgentModelConfigWithKey<HaloLlmApiKeyScopeFields> {
  return {
    id: "cfg-1",
    organizationId: "org-1",
    projectId: null,
    llmApiKeyId: "key-1",
    provider: "anthropic",
    adapter: LLMAdapter.Anthropic,
    model: "claude-sonnet-4-5",
    smallModel: null,
    modelParams: null,
    blockedAt: null,
    blockReason: null,
    blockMessage: null,
    llmApiKey: makeKey(),
    ...overrides,
  };
}

describe("Halo connection scope helpers", () => {
  it("allows only same-org org-level keys for org Halo defaults", () => {
    expect(
      isLlmApiKeyAllowedForOrgHaloDefault(
        { organizationId: "org-1", projectId: null },
        "org-1",
      ),
    ).toBe(true);
    // Rejects project keys even inside the same org
    expect(
      isLlmApiKeyAllowedForOrgHaloDefault(
        { organizationId: null, projectId: "proj-1" },
        "org-1",
      ),
    ).toBe(false);
    expect(
      isLlmApiKeyAllowedForOrgHaloDefault(
        { organizationId: "org-1", projectId: "proj-1" },
        "org-1",
      ),
    ).toBe(false);
    // Rejects other org keys
    expect(
      isLlmApiKeyAllowedForOrgHaloDefault(
        { organizationId: "org-2", projectId: null },
        "org-1",
      ),
    ).toBe(false);
  });

  it("allows only own project key or parent org key for project Halo configs", () => {
    const scope = { projectId: "proj-1", organizationId: "org-1" };
    // Own project key
    expect(
      isLlmApiKeyAllowedForProjectHaloConfig(
        { organizationId: null, projectId: "proj-1" },
        scope,
      ),
    ).toBe(true);
    // Parent org key
    expect(
      isLlmApiKeyAllowedForProjectHaloConfig(
        { organizationId: "org-1", projectId: null },
        scope,
      ),
    ).toBe(true);
    // Sibling project key
    expect(
      isLlmApiKeyAllowedForProjectHaloConfig(
        { organizationId: null, projectId: "proj-2" },
        scope,
      ),
    ).toBe(false);
    // Other org key
    expect(
      isLlmApiKeyAllowedForProjectHaloConfig(
        { organizationId: "org-2", projectId: null },
        scope,
      ),
    ).toBe(false);
  });
});

describe("evaluateInAppAgentAvailabilityFromData (centralized Halo gate)", () => {
  it("fails closed when instance switch is disabled regardless of BYOK or aiFeaturesEnabled", () => {
    const decision = evaluateInAppAgentAvailabilityFromData({
      instanceEnabled: false,
      instanceModel: INSTANCE_MODEL,
      organizationId: "org-1",
      projectId: "proj-1",
      aiFeaturesEnabled: true,
      projectConfig: makeConfig({
        projectId: "proj-1",
        llmApiKey: makeKey({ projectId: "proj-1", organizationId: null }),
      }),
      organizationConfig: makeConfig(),
    });

    expect(decision).toMatchObject({
      available: false,
      reason: "instance_disabled",
    });
  });

  it("allows valid org default BYOK even when organization.aiFeaturesEnabled is false and no instance model exists", () => {
    const decision = evaluateInAppAgentAvailabilityFromData({
      instanceEnabled: true,
      instanceModel: undefined,
      organizationId: "org-1",
      projectId: "proj-1",
      aiFeaturesEnabled: false,
      projectConfig: null,
      organizationConfig: makeConfig(),
    });

    expect(decision).toMatchObject({
      available: true,
      source: "organization_connection",
      configScope: "organization",
      connectionScope: "organization",
      model: "claude-sonnet-4-5",
      aiFeaturesEnabled: false,
      instanceModelConfigured: false,
    });
  });

  it("allows valid project override BYOK using own project key or parent org key even when aiFeaturesEnabled is false", () => {
    const ownKeyDecision = evaluateInAppAgentAvailabilityFromData({
      instanceEnabled: true,
      instanceModel: undefined,
      organizationId: "org-1",
      projectId: "proj-1",
      aiFeaturesEnabled: false,
      projectConfig: makeConfig({
        projectId: "proj-1",
        llmApiKeyId: "proj-key",
        model: "gpt-5",
        llmApiKey: makeKey({
          id: "proj-key",
          organizationId: null,
          projectId: "proj-1",
          provider: "openai-prod",
          adapter: LLMAdapter.OpenAI,
        }),
      }),
      organizationConfig: null,
    });

    expect(ownKeyDecision).toMatchObject({
      available: true,
      source: "project_connection",
      configScope: "project",
      connectionScope: "project",
      model: "gpt-5",
    });

    const parentOrgKeyDecision = evaluateInAppAgentAvailabilityFromData({
      instanceEnabled: true,
      instanceModel: undefined,
      organizationId: "org-1",
      projectId: "proj-1",
      aiFeaturesEnabled: false,
      projectConfig: makeConfig({
        projectId: "proj-1",
        llmApiKeyId: "org-key",
        model: "claude-sonnet-4-5",
        llmApiKey: makeKey({
          id: "org-key",
          organizationId: "org-1",
          projectId: null,
        }),
      }),
      organizationConfig: null,
    });

    expect(parentOrgKeyDecision).toMatchObject({
      available: true,
      source: "organization_connection",
      configScope: "project",
      connectionScope: "organization",
    });
  });

  it("fails closed when project override is broken/deleted — never inherits org default or managed model", () => {
    const decision = evaluateInAppAgentAvailabilityFromData({
      instanceEnabled: true,
      instanceModel: INSTANCE_MODEL,
      organizationId: "org-1",
      projectId: "proj-1",
      aiFeaturesEnabled: true,
      projectConfig: makeConfig({
        projectId: "proj-1",
        llmApiKeyId: null,
        llmApiKey: null,
        blockedAt: new Date("2026-12-15T00:00:00Z"),
        blockReason: "LLM_CONNECTION_DELETED",
        blockMessage: "Deleted connection",
      }),
      organizationConfig: makeConfig(),
    });

    expect(decision).toMatchObject({
      available: false,
      reason: "project_config_blocked",
      blockedScope: "project",
      blockReason: "LLM_CONNECTION_DELETED",
    });
  });

  it("fails closed when org default is broken/deleted — never falls back to managed model", () => {
    const decision = evaluateInAppAgentAvailabilityFromData({
      instanceEnabled: true,
      instanceModel: INSTANCE_MODEL,
      organizationId: "org-1",
      projectId: "proj-1",
      aiFeaturesEnabled: true,
      projectConfig: null,
      organizationConfig: makeConfig({
        llmApiKeyId: null,
        llmApiKey: null,
        blockedAt: new Date("2026-12-15T00:00:00Z"),
        blockReason: "LLM_CONNECTION_DELETED",
      }),
    });

    expect(decision).toMatchObject({
      available: false,
      reason: "organization_config_blocked",
      blockedScope: "organization",
      blockReason: "LLM_CONNECTION_DELETED",
    });
  });

  it("fails closed at runtime if an org default points to a project key or a project override points to a sibling/other-org key", () => {
    const orgWithProjectKey = evaluateInAppAgentAvailabilityFromData({
      instanceEnabled: true,
      instanceModel: INSTANCE_MODEL,
      organizationId: "org-1",
      projectId: "proj-1",
      aiFeaturesEnabled: true,
      projectConfig: null,
      organizationConfig: makeConfig({
        llmApiKey: makeKey({ organizationId: null, projectId: "proj-1" }),
      }),
    });
    expect(orgWithProjectKey).toMatchObject({
      available: false,
      reason: "organization_config_blocked",
      blockReason: "LLM_CONNECTION_INACCESSIBLE",
    });

    const projectWithSiblingKey = evaluateInAppAgentAvailabilityFromData({
      instanceEnabled: true,
      instanceModel: INSTANCE_MODEL,
      organizationId: "org-1",
      projectId: "proj-1",
      aiFeaturesEnabled: true,
      projectConfig: makeConfig({
        projectId: "proj-1",
        llmApiKey: makeKey({ organizationId: null, projectId: "proj-sibling" }),
      }),
      organizationConfig: makeConfig(),
    });
    expect(projectWithSiblingKey).toMatchObject({
      available: false,
      reason: "project_config_blocked",
      blockReason: "LLM_CONNECTION_INACCESSIBLE",
    });

    const projectWithOtherOrgKey = evaluateInAppAgentAvailabilityFromData({
      instanceEnabled: true,
      instanceModel: INSTANCE_MODEL,
      organizationId: "org-1",
      projectId: "proj-1",
      aiFeaturesEnabled: true,
      projectConfig: makeConfig({
        projectId: "proj-1",
        llmApiKey: makeKey({ organizationId: "org-other", projectId: null }),
      }),
      organizationConfig: null,
    });
    expect(projectWithOtherOrgKey).toMatchObject({
      available: false,
      reason: "project_config_blocked",
      blockReason: "LLM_CONNECTION_INACCESSIBLE",
    });
  });

  it("uses managed instance model when no BYOK config exists and aiFeaturesEnabled is true", () => {
    const decision = evaluateInAppAgentAvailabilityFromData({
      instanceEnabled: true,
      instanceModel: INSTANCE_MODEL,
      organizationId: "org-1",
      projectId: "proj-1",
      aiFeaturesEnabled: true,
      projectConfig: null,
      organizationConfig: null,
    });

    expect(decision).toMatchObject({
      available: true,
      source: "instance",
      model: INSTANCE_MODEL.modelId,
      smallModel: INSTANCE_MODEL.titleModelId,
    });
  });

  it("distinguishes ai_features_disabled vs instance_model_unconfigured when no BYOK config exists", () => {
    expect(
      evaluateInAppAgentAvailabilityFromData({
        instanceEnabled: true,
        instanceModel: INSTANCE_MODEL,
        organizationId: "org-1",
        projectId: "proj-1",
        aiFeaturesEnabled: false,
        projectConfig: null,
        organizationConfig: null,
      }),
    ).toMatchObject({
      available: false,
      reason: "ai_features_disabled",
      instanceModelConfigured: true,
    });

    expect(
      evaluateInAppAgentAvailabilityFromData({
        instanceEnabled: true,
        instanceModel: undefined,
        organizationId: "org-1",
        projectId: "proj-1",
        aiFeaturesEnabled: true,
        projectConfig: null,
        organizationConfig: null,
      }),
    ).toMatchObject({
      available: false,
      reason: "instance_model_unconfigured",
      instanceModelConfigured: false,
    });
  });
});

describe("validateHaloConnectionForScope", () => {
  it("rejects project keys and other-org keys for org Halo defaults before any test or save", async () => {
    const prisma = {
      llmApiKeys: {
        findUnique: vi
          .fn()
          .mockResolvedValueOnce(
            makeKey({
              id: "proj-key",
              organizationId: null,
              projectId: "proj-1",
            }),
          )
          .mockResolvedValueOnce(
            makeKey({
              id: "other-org-key",
              organizationId: "org-2",
              projectId: null,
            }),
          )
          .mockResolvedValueOnce(
            makeKey({
              id: "typesafe-key",
              organizationId: "org-1",
              projectId: null,
              adapter: LLMAdapter.TypeSafe,
            }),
          ),
      },
    } as unknown as PrismaClient;

    await expect(
      validateHaloConnectionForScope({
        prisma,
        scope: { type: "organization", organizationId: "org-1" },
        llmApiKeyId: "proj-key",
      }),
    ).rejects.toThrow(/organization-level LLM connections/i);

    await expect(
      validateHaloConnectionForScope({
        prisma,
        scope: { type: "organization", organizationId: "org-1" },
        llmApiKeyId: "other-org-key",
      }),
    ).rejects.toThrow(/organization-level LLM connections/i);

    await expect(
      validateHaloConnectionForScope({
        prisma,
        scope: { type: "organization", organizationId: "org-1" },
        llmApiKeyId: "typesafe-key",
      }),
    ).rejects.toThrow(/not supported for Halo/i);
  });

  it("rejects sibling project keys and other-org keys for project Halo overrides", async () => {
    const prisma = {
      project: {
        findFirst: vi.fn().mockResolvedValue({ id: "proj-1", orgId: "org-1" }),
      },
      llmApiKeys: {
        findUnique: vi
          .fn()
          .mockResolvedValueOnce(
            makeKey({
              id: "sibling-key",
              organizationId: null,
              projectId: "proj-2",
            }),
          )
          .mockResolvedValueOnce(
            makeKey({
              id: "other-org-key",
              organizationId: "org-2",
              projectId: null,
            }),
          ),
      },
    } as unknown as PrismaClient;

    await expect(
      validateHaloConnectionForScope({
        prisma,
        scope: {
          type: "project",
          projectId: "proj-1",
          organizationId: "org-1",
        },
        llmApiKeyId: "sibling-key",
      }),
    ).rejects.toThrow(/project's LLM connections or its parent organization/i);

    await expect(
      validateHaloConnectionForScope({
        prisma,
        scope: {
          type: "project",
          projectId: "proj-1",
          organizationId: "org-1",
        },
        llmApiKeyId: "other-org-key",
      }),
    ).rejects.toThrow(/project's LLM connections or its parent organization/i);
  });
});

describe("deletion and transfer reconciliation", () => {
  it("marks affected configs blocked on key deletion without deleting rows", async () => {
    const updateMany = vi.fn().mockResolvedValue({ count: 2 });
    const tx = {
      inAppAgentModelConfig: { updateMany },
    } as unknown as Prisma.TransactionClient;

    const result = await handleInAppAgentLlmApiKeyDeletion(tx, {
      llmApiKeyId: "key-1",
      provider: "anthropic",
    });

    expect(result).toEqual({ blockedCount: 2 });
    expect(updateMany).toHaveBeenCalledWith({
      where: { llmApiKeyId: "key-1" },
      data: expect.objectContaining({
        llmApiKeyId: null,
        blockReason: "LLM_CONNECTION_DELETED",
      }),
    });
  });

  it("blocks a project override on transfer when it pointed to the source org connection, and keeps own project connection", async () => {
    const update = vi.fn().mockResolvedValue({});
    const txOldOrgKey = {
      inAppAgentModelConfig: {
        findUnique: vi.fn().mockResolvedValue(
          makeConfig({
            id: "cfg-proj",
            organizationId: "org-target",
            projectId: "proj-1",
            llmApiKeyId: "org-source-key",
            llmApiKey: makeKey({
              id: "org-source-key",
              organizationId: "org-source",
              projectId: null,
            }),
          }),
        ),
        update,
      },
    } as unknown as Prisma.TransactionClient;

    expect(
      await reconcileInAppAgentModelConfigForProjectTransfer(txOldOrgKey, {
        projectId: "proj-1",
        targetOrganizationId: "org-target",
      }),
    ).toEqual({ status: "blocked" });
    expect(update).toHaveBeenCalledWith({
      where: { id: "cfg-proj" },
      data: expect.objectContaining({
        llmApiKeyId: null,
        blockReason: "LLM_CONNECTION_INACCESSIBLE",
      }),
    });

    const updateKept = vi.fn();
    const txOwnKey = {
      inAppAgentModelConfig: {
        findUnique: vi.fn().mockResolvedValue(
          makeConfig({
            id: "cfg-proj",
            organizationId: "org-target",
            projectId: "proj-1",
            llmApiKeyId: "proj-own-key",
            llmApiKey: makeKey({
              id: "proj-own-key",
              organizationId: null,
              projectId: "proj-1",
            }),
          }),
        ),
        update: updateKept,
      },
    } as unknown as Prisma.TransactionClient;

    expect(
      await reconcileInAppAgentModelConfigForProjectTransfer(txOwnKey, {
        projectId: "proj-1",
        targetOrganizationId: "org-target",
      }),
    ).toEqual({ status: "kept" });
    expect(updateKept).not.toHaveBeenCalled();
  });
});

describe("privacy, redaction, and reasoning helpers", () => {
  it("disables Cloud internal tracing for BYOK sources and preserves it for instance runs", () => {
    expect(
      shouldDisableCloudInternalTracingForHaloSource("organization_connection"),
    ).toBe(true);
    expect(
      shouldDisableCloudInternalTracingForHaloSource("project_connection"),
    ).toBe(true);
    expect(shouldDisableCloudInternalTracingForHaloSource("instance")).toBe(
      false,
    );
  });

  it("redacts decrypted API keys, extra headers, Bearer tokens, and ?key= query strings", () => {
    const raw =
      "401 Unauthorized for https://api.example.com/v1?key=AIzaSecret12345 with Bearer sk-ant-secret-999999 and x-api-key: my-custom-secret-hdr";
    const redacted = redactHaloModelError(raw, [
      "sk-ant-secret-999999",
      "my-custom-secret-hdr",
    ]);

    expect(redacted).not.toContain("sk-ant-secret-999999");
    expect(redacted).not.toContain("my-custom-secret-hdr");
    expect(redacted).not.toContain("AIzaSecret12345");
    expect(redacted).toContain("[REDACTED]");
  });

  it("infers adaptive reasoning for Claude 4.5+ and none for older/non-reasoning models", () => {
    expect(
      inferDefaultHaloReasoningStrategy({
        adapter: LLMAdapter.Anthropic,
        modelId: "claude-sonnet-4-5",
      }),
    ).toBe("adaptive");
    expect(
      inferDefaultHaloReasoningStrategy({
        adapter: LLMAdapter.Anthropic,
        modelId: "claude-3-5-sonnet-20241022",
      }),
    ).toBe("none");
    expect(
      inferDefaultHaloReasoningStrategy({
        adapter: LLMAdapter.OpenAI,
        modelId: "gpt-4o",
        config: { useResponsesApi: false },
      }),
    ).toBe("none");
    expect(
      inferDefaultHaloReasoningStrategy({
        adapter: LLMAdapter.OpenAI,
        modelId: "gpt-5",
        config: { useResponsesApi: true },
      }),
    ).toBe("responses_auto");
  });
});
