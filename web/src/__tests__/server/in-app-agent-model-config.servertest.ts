import { randomUUID } from "crypto";
import { afterAll, beforeEach, describe, expect, it } from "vitest";

import { encrypt } from "@langfuse/shared/encryption";
import { LLMAdapter } from "@langfuse/shared/src/server";
import { prisma } from "@langfuse/shared/src/db";
import { env as sharedEnv } from "@langfuse/shared/src/env";
import { appRouter } from "@/src/server/api/root";
import { createInnerTRPCContext } from "@/src/server/api/trpc";
import { createSession } from "@/src/__tests__/fixtures/session-factory";
import { LlmConnectionService } from "@/src/features/llm-api-key/server/llmConnectionService";
import { ProjectService } from "@/src/features/projects/server/projectService";
import { assertInAppAgentAvailable } from "@/src/features/in-app-agent/server/availability";

const originalInAppAgentEnabled = sharedEnv.LANGFUSE_IN_APP_AGENT_ENABLED;

async function createMultiTenantFixture() {
  const suffix = randomUUID().slice(0, 8);
  const orgAId = `org-a-${suffix}`;
  const orgBId = `org-b-${suffix}`;
  const projA1Id = `proj-a1-${suffix}`;
  const projA2Id = `proj-a2-${suffix}`;
  const projB1Id = `proj-b1-${suffix}`;
  const userId = `user-${suffix}`;

  await prisma.user.create({
    data: {
      id: userId,
      email: `halo-byok-${suffix}@example.com`,
      name: "Halo BYOK Admin",
    },
  });

  await prisma.organization.createMany({
    data: [
      { id: orgAId, name: `Org A ${suffix}`, aiFeaturesEnabled: false },
      { id: orgBId, name: `Org B ${suffix}`, aiFeaturesEnabled: false },
    ],
  });

  await prisma.project.createMany({
    data: [
      { id: projA1Id, orgId: orgAId, name: `Proj A1 ${suffix}` },
      { id: projA2Id, orgId: orgAId, name: `Proj A2 ${suffix}` },
      { id: projB1Id, orgId: orgBId, name: `Proj B1 ${suffix}` },
    ],
  });

  const [orgAKey, orgBKey, projA1Key, projA2Key, orgATypesafeKey] =
    await Promise.all([
      prisma.llmApiKeys.create({
        data: {
          organizationId: orgAId,
          projectId: null,
          provider: `org-a-anthropic-${suffix}`,
          adapter: LLMAdapter.Anthropic,
          displaySecretKey: "sk-ant-...orgA",
          secretKey: encrypt("sk-ant-org-a-secret-key"),
        },
      }),
      prisma.llmApiKeys.create({
        data: {
          organizationId: orgBId,
          projectId: null,
          provider: `org-b-anthropic-${suffix}`,
          adapter: LLMAdapter.Anthropic,
          displaySecretKey: "sk-ant-...orgB",
          secretKey: encrypt("sk-ant-org-b-secret-key"),
        },
      }),
      prisma.llmApiKeys.create({
        data: {
          organizationId: null,
          projectId: projA1Id,
          provider: `proj-a1-openai-${suffix}`,
          adapter: LLMAdapter.OpenAI,
          displaySecretKey: "sk-...projA1",
          secretKey: encrypt("sk-proj-a1-secret-key"),
        },
      }),
      prisma.llmApiKeys.create({
        data: {
          organizationId: null,
          projectId: projA2Id,
          provider: `proj-a2-openai-${suffix}`,
          adapter: LLMAdapter.OpenAI,
          displaySecretKey: "sk-...projA2",
          secretKey: encrypt("sk-proj-a2-secret-key"),
        },
      }),
      prisma.llmApiKeys.create({
        data: {
          organizationId: orgAId,
          projectId: null,
          provider: `org-a-typesafe-${suffix}`,
          adapter: LLMAdapter.TypeSafe,
          displaySecretKey: "ts-...orgA",
          secretKey: encrypt("ts-org-a-secret"),
        },
      }),
    ]);

  const session = createSession({
    user: {
      id: userId,
      email: `halo-byok-${suffix}@example.com`,
    },
    organizations: [
      {
        id: orgAId,
        name: `Org A ${suffix}`,
        role: "OWNER",
        plan: "cloud:pro",
        aiFeaturesEnabled: false,
        projects: [
          { id: projA1Id, name: `Proj A1 ${suffix}`, role: "OWNER" },
          { id: projA2Id, name: `Proj A2 ${suffix}`, role: "OWNER" },
        ],
      },
      {
        id: orgBId,
        name: `Org B ${suffix}`,
        role: "OWNER",
        plan: "cloud:pro",
        aiFeaturesEnabled: false,
        projects: [{ id: projB1Id, name: `Proj B1 ${suffix}`, role: "OWNER" }],
      },
    ],
  });

  const caller = appRouter.createCaller(
    createInnerTRPCContext({ session, headers: {} }),
  );

  return {
    orgAId,
    orgBId,
    projA1Id,
    projA2Id,
    projB1Id,
    userId,
    orgAKey,
    orgBKey,
    projA1Key,
    projA2Key,
    orgATypesafeKey,
    session,
    caller,
    cleanup: async () => {
      await prisma.organization.deleteMany({
        where: { id: { in: [orgAId, orgBId] } },
      });
      await prisma.user.deleteMany({ where: { id: userId } });
    },
  };
}

describe("Halo BYOK model configuration, scope enforcement, deletion & transfer", () => {
  beforeEach(() => {
    (sharedEnv as Record<string, unknown>).LANGFUSE_IN_APP_AGENT_ENABLED =
      "true";
  });

  afterAll(() => {
    (sharedEnv as Record<string, unknown>).LANGFUSE_IN_APP_AGENT_ENABLED =
      originalInAppAgentEnabled;
  });

  it("enforces DB uniqueness and composite project/org tenant FK on in_app_agent_model_configs", async () => {
    const fx = await createMultiTenantFixture();
    try {
      // One org default per org via partial unique index
      await prisma.inAppAgentModelConfig.create({
        data: {
          organizationId: fx.orgAId,
          projectId: null,
          llmApiKeyId: fx.orgAKey.id,
          provider: fx.orgAKey.provider,
          adapter: fx.orgAKey.adapter,
          model: "claude-sonnet-4-5",
        },
      });
      await expect(
        prisma.inAppAgentModelConfig.create({
          data: {
            organizationId: fx.orgAId,
            projectId: null,
            llmApiKeyId: fx.orgAKey.id,
            provider: fx.orgAKey.provider,
            adapter: fx.orgAKey.adapter,
            model: "claude-opus-4-5",
          },
        }),
      ).rejects.toThrow();

      // Composite FK rejects project_id belonging to orgA paired with orgB
      await expect(
        prisma.inAppAgentModelConfig.create({
          data: {
            organizationId: fx.orgBId,
            projectId: fx.projA1Id,
            llmApiKeyId: fx.orgBKey.id,
            provider: fx.orgBKey.provider,
            adapter: fx.orgBKey.adapter,
            model: "claude-sonnet-4-5",
          },
        }),
      ).rejects.toThrow();
    } finally {
      await fx.cleanup();
    }
  });

  it("enforces strict connection scope in pickers and rejects out-of-scope keys before test/save", async () => {
    const fx = await createMultiTenantFixture();
    try {
      // Org picker returns ONLY orgA's org-level supported connections (never project keys, never orgB, never typesafe)
      const orgData = await fx.caller.inAppAgent.modelConfig.getOrganization({
        orgId: fx.orgAId,
      });
      expect(orgData.availableConnections.map((c) => c.id)).toEqual([
        fx.orgAKey.id,
      ]);

      // Project picker returns ONLY projA1's own key + parent orgA's key (never sibling projA2, never orgB, never typesafe)
      const projData = await fx.caller.inAppAgent.modelConfig.getProject({
        projectId: fx.projA1Id,
      });
      expect(projData.availableConnections.map((c) => c.id).sort()).toEqual(
        [fx.orgAKey.id, fx.projA1Key.id].sort(),
      );

      // Server rejects project key & other-org key & typesafe for org default BEFORE any probe
      await expect(
        fx.caller.inAppAgent.modelConfig.testOrganization({
          orgId: fx.orgAId,
          llmApiKeyId: fx.projA1Key.id,
          model: "gpt-5",
        }),
      ).rejects.toThrow(/organization-level LLM connections/i);

      await expect(
        fx.caller.inAppAgent.modelConfig.upsertOrganization({
          orgId: fx.orgAId,
          llmApiKeyId: fx.orgBKey.id,
          model: "claude-sonnet-4-5",
        }),
      ).rejects.toThrow(/organization-level LLM connections/i);

      await expect(
        fx.caller.inAppAgent.modelConfig.testOrganization({
          orgId: fx.orgAId,
          llmApiKeyId: fx.orgATypesafeKey.id,
          model: "ts-model",
        }),
      ).rejects.toThrow(/not supported for Halo/i);

      // Server rejects sibling project key & other-org key for project override BEFORE any probe
      await expect(
        fx.caller.inAppAgent.modelConfig.testProject({
          projectId: fx.projA1Id,
          llmApiKeyId: fx.projA2Key.id,
          model: "gpt-5",
        }),
      ).rejects.toThrow(
        /project's LLM connections or its parent organization/i,
      );

      await expect(
        fx.caller.inAppAgent.modelConfig.upsertProject({
          projectId: fx.projA1Id,
          llmApiKeyId: fx.orgBKey.id,
          model: "claude-sonnet-4-5",
        }),
      ).rejects.toThrow(
        /project's LLM connections or its parent organization/i,
      );
    } finally {
      await fx.cleanup();
    }
  });

  it("enables Halo via BYOK even with aiFeaturesEnabled=false and fails closed on connection deletion", async () => {
    const fx = await createMultiTenantFixture();
    try {
      // Initially disabled because aiFeaturesEnabled=false and no BYOK config
      const initial = await fx.caller.inAppAgent.availability({
        projectId: fx.projA1Id,
      });
      expect(initial.decision).toMatchObject({
        available: false,
        reason: "ai_features_disabled",
      });

      // Configure org default BYOK (aiFeaturesEnabled remains false!)
      await prisma.inAppAgentModelConfig.create({
        data: {
          organizationId: fx.orgAId,
          projectId: null,
          llmApiKeyId: fx.orgAKey.id,
          provider: fx.orgAKey.provider,
          adapter: fx.orgAKey.adapter,
          model: "claude-sonnet-4-5",
        },
      });

      const withOrgByok = await fx.caller.inAppAgent.availability({
        projectId: fx.projA1Id,
      });
      expect(withOrgByok.decision).toMatchObject({
        available: true,
        source: "organization_connection",
        configScope: "organization",
        aiFeaturesEnabled: false,
      });

      const asserted = await assertInAppAgentAvailable({
        prisma,
        projectId: fx.projA1Id,
        user: fx.session.user!,
        requireRunnableModel: true,
      });
      expect(asserted.aiTelemetryEnabled).toBe(false);

      // Turn aiFeaturesEnabled=true, then delete the org connection -> MUST fail closed, never fall back to managed model!
      await prisma.organization.update({
        where: { id: fx.orgAId },
        data: { aiFeaturesEnabled: true },
      });

      await new LlmConnectionService().delete({
        owner: { type: "organization", organizationId: fx.orgAId },
        id: fx.orgAKey.id,
        actor: {
          session: {
            ...fx.session,
            orgId: fx.orgAId,
            orgRole: "OWNER",
          } as never,
        },
      });

      const afterDelete = await fx.caller.inAppAgent.availability({
        projectId: fx.projA1Id,
      });
      expect(afterDelete.decision).toMatchObject({
        available: false,
        reason: "organization_config_blocked",
        blockedScope: "organization",
        blockReason: "LLM_CONNECTION_DELETED",
      });

      await expect(
        assertInAppAgentAvailable({
          prisma,
          projectId: fx.projA1Id,
          user: fx.session.user!,
          requireRunnableModel: true,
        }),
      ).rejects.toThrow(/deleted/i);
    } finally {
      await fx.cleanup();
    }
  });

  it("reconciles project Halo overrides on project transfer: blocks old-org key and preserves own project key", async () => {
    const fx = await createMultiTenantFixture();
    try {
      // Case 1: projA1 uses parent orgA's connection -> transfer to orgB -> must block & update organizationId
      await prisma.inAppAgentModelConfig.create({
        data: {
          organizationId: fx.orgAId,
          projectId: fx.projA1Id,
          llmApiKeyId: fx.orgAKey.id,
          provider: fx.orgAKey.provider,
          adapter: fx.orgAKey.adapter,
          model: "claude-sonnet-4-5",
        },
      });
      // Case 2: projA2 uses its own project connection -> transfer to orgB -> must stay valid & update organizationId
      await prisma.inAppAgentModelConfig.create({
        data: {
          organizationId: fx.orgAId,
          projectId: fx.projA2Id,
          llmApiKeyId: fx.projA2Key.id,
          provider: fx.projA2Key.provider,
          adapter: fx.projA2Key.adapter,
          model: "gpt-5",
        },
      });

      const projectService = new ProjectService(prisma);
      await projectService.transfer({
        organizationId: fx.orgAId,
        targetOrganizationId: fx.orgBId,
        projectId: fx.projA1Id,
        actor: {
          session: {
            ...fx.session,
            orgId: fx.orgAId,
            orgRole: "OWNER",
            projectId: fx.projA1Id,
            projectRole: "OWNER",
          } as never,
        },
      });
      await projectService.transfer({
        organizationId: fx.orgAId,
        targetOrganizationId: fx.orgBId,
        projectId: fx.projA2Id,
        actor: {
          session: {
            ...fx.session,
            orgId: fx.orgAId,
            orgRole: "OWNER",
            projectId: fx.projA2Id,
            projectRole: "OWNER",
          } as never,
        },
      });

      const projA1Config = await prisma.inAppAgentModelConfig.findUniqueOrThrow(
        { where: { projectId: fx.projA1Id } },
      );
      expect(projA1Config.organizationId).toBe(fx.orgBId);
      expect(projA1Config.llmApiKeyId).toBeNull();
      expect(projA1Config.blockedAt).toBeInstanceOf(Date);
      expect(projA1Config.blockReason).toBe("LLM_CONNECTION_INACCESSIBLE");

      const projA2Config = await prisma.inAppAgentModelConfig.findUniqueOrThrow(
        { where: { projectId: fx.projA2Id } },
      );
      expect(projA2Config.organizationId).toBe(fx.orgBId);
      expect(projA2Config.llmApiKeyId).toBe(fx.projA2Key.id);
      expect(projA2Config.blockedAt).toBeNull();
    } finally {
      await fx.cleanup();
    }
  });
});
