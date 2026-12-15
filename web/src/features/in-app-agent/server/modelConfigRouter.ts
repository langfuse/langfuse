import { z } from "zod";

import {
  isHaloSupportedAdapter,
  UpsertOrganizationHaloModelConfigInputSchema,
  UpsertProjectHaloModelConfigInputSchema,
} from "@langfuse/shared/in-app-agent";
import {
  evaluateInAppAgentAvailabilityForProject,
  parseHaloModelParams,
  testHaloModelConnection,
  validateHaloConnectionForScope,
} from "@langfuse/shared/in-app-agent/server/modelConfig";
import { getInAppAgentModelConfig } from "@langfuse/shared/in-app-agent/server/modelProvider";
import { auditLog } from "@/src/features/audit-logs/auditLog";
import {
  hasOrganizationAccess,
  throwIfNoOrganizationAccess,
} from "@/src/features/rbac/utils/checkOrganizationAccess";
import {
  hasProjectAccess,
  throwIfNoProjectAccess,
} from "@/src/features/rbac/utils/checkProjectAccess";
import {
  createTRPCRouter,
  protectedOrganizationProcedure,
  protectedOrganizationProcedureWithoutTracing,
  protectedProjectProcedure,
  protectedProjectProcedureWithoutTracing,
} from "@/src/server/api/trpc";

type SafeHaloConnectionOption = {
  id: string;
  provider: string;
  adapter: string;
  displaySecretKey: string;
  customModels: string[];
  withDefaultModels: boolean;
  scope: "organization" | "project";
};

function serializeStoredConfig(
  row: {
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
    updatedAt: Date;
    llmApiKey?: {
      id: string;
      provider: string;
      adapter: string;
      displaySecretKey: string;
      projectId: string | null;
      organizationId: string | null;
    } | null;
  } | null,
) {
  if (!row) {
    return null;
  }
  let connectionScope: "project" | "organization" | null = null;
  if (row.llmApiKey) {
    connectionScope = row.llmApiKey.projectId ? "project" : "organization";
  }
  return {
    id: row.id,
    organizationId: row.organizationId,
    projectId: row.projectId,
    llmApiKeyId: row.llmApiKeyId,
    provider: row.llmApiKey?.provider ?? row.provider,
    adapter: row.llmApiKey?.adapter ?? row.adapter,
    model: row.model,
    smallModel: row.smallModel,
    modelParams: parseHaloModelParams(row.modelParams),
    blockedAt: row.blockedAt,
    blockReason: row.blockReason,
    blockMessage: row.blockMessage,
    updatedAt: row.updatedAt,
    connectionDisplaySecretKey: row.llmApiKey?.displaySecretKey ?? null,
    connectionScope,
  };
}

export const haloModelConfigRouter = createTRPCRouter({
  getOrganization: protectedOrganizationProcedure
    .input(z.object({ orgId: z.string() }))
    .query(async ({ ctx, input }) => {
      throwIfNoOrganizationAccess({
        session: ctx.session,
        organizationId: input.orgId,
        scope: "organizationSettings:read",
      });

      const canReadConnections = hasOrganizationAccess({
        session: ctx.session,
        organizationId: input.orgId,
        scope: "organizationLlmApiKeys:read",
      });

      const [organization, config, orgConnections] = await Promise.all([
        ctx.prisma.organization.findUnique({
          where: { id: input.orgId },
          select: { aiFeaturesEnabled: true },
        }),
        ctx.prisma.inAppAgentModelConfig.findFirst({
          where: {
            organizationId: input.orgId,
            projectId: null,
          },
          include: {
            llmApiKey: {
              select: {
                id: true,
                provider: true,
                adapter: true,
                displaySecretKey: true,
                projectId: true,
                organizationId: true,
              },
            },
          },
        }),
        canReadConnections
          ? ctx.prisma.llmApiKeys.findMany({
              where: {
                organizationId: input.orgId,
                projectId: null,
              },
              orderBy: { provider: "asc" },
              select: {
                id: true,
                provider: true,
                adapter: true,
                displaySecretKey: true,
                customModels: true,
                withDefaultModels: true,
              },
            })
          : Promise.resolve([]),
      ]);

      const availableConnections: SafeHaloConnectionOption[] = orgConnections
        .filter((connection) => isHaloSupportedAdapter(connection.adapter))
        .map((connection) => ({
          ...connection,
          scope: "organization",
        }));

      const instanceModel = getInAppAgentModelConfig();

      return {
        config: serializeStoredConfig(config),
        availableConnections,
        aiFeaturesEnabled: organization?.aiFeaturesEnabled ?? false,
        instanceModelConfigured: Boolean(instanceModel),
        instanceModel: instanceModel
          ? {
              provider: instanceModel.provider,
              model: instanceModel.modelId,
            }
          : null,
      };
    }),

  testOrganization: protectedOrganizationProcedureWithoutTracing
    .input(UpsertOrganizationHaloModelConfigInputSchema)
    .mutation(async ({ ctx, input }) => {
      throwIfNoOrganizationAccess({
        session: ctx.session,
        organizationId: input.orgId,
        scope: "organization:update",
      });

      const result = await testHaloModelConnection({
        prisma: ctx.prisma,
        scope: { type: "organization", organizationId: input.orgId },
        llmApiKeyId: input.llmApiKeyId,
        model: input.model,
        smallModel: input.smallModel ?? null,
      });

      return {
        success: true,
        provider: result.provider,
        adapter: result.adapter,
        modelParams: result.modelParams,
      };
    }),

  upsertOrganization: protectedOrganizationProcedureWithoutTracing
    .input(UpsertOrganizationHaloModelConfigInputSchema)
    .mutation(async ({ ctx, input }) => {
      throwIfNoOrganizationAccess({
        session: ctx.session,
        organizationId: input.orgId,
        scope: "organization:update",
      });

      const { key } = await validateHaloConnectionForScope({
        prisma: ctx.prisma,
        scope: { type: "organization", organizationId: input.orgId },
        llmApiKeyId: input.llmApiKeyId,
      });

      const probe = await testHaloModelConnection({
        prisma: ctx.prisma,
        scope: { type: "organization", organizationId: input.orgId },
        llmApiKeyId: input.llmApiKeyId,
        model: input.model,
        smallModel: input.smallModel ?? null,
      });

      const saved = await ctx.prisma.$transaction(async (tx) => {
        const existing = await tx.inAppAgentModelConfig.findFirst({
          where: {
            organizationId: input.orgId,
            projectId: null,
          },
        });

        const data = {
          organizationId: input.orgId,
          projectId: null,
          llmApiKeyId: key.id,
          provider: key.provider,
          adapter: key.adapter,
          model: input.model,
          smallModel: input.smallModel ?? null,
          modelParams: probe.modelParams,
          blockedAt: null,
          blockReason: null,
          blockMessage: null,
          updatedByUserId: ctx.session.user.id,
        };

        const row = existing
          ? await tx.inAppAgentModelConfig.update({
              where: { id: existing.id },
              data,
              include: {
                llmApiKey: {
                  select: {
                    id: true,
                    provider: true,
                    adapter: true,
                    displaySecretKey: true,
                    projectId: true,
                    organizationId: true,
                  },
                },
              },
            })
          : await tx.inAppAgentModelConfig.create({
              data: {
                ...data,
                createdByUserId: ctx.session.user.id,
              },
              include: {
                llmApiKey: {
                  select: {
                    id: true,
                    provider: true,
                    adapter: true,
                    displaySecretKey: true,
                    projectId: true,
                    organizationId: true,
                  },
                },
              },
            });

        await auditLog(
          {
            session: ctx.session,
            resourceType: "inAppAgentModelConfig",
            resourceId: row.id,
            action: existing ? "update" : "create",
            before: existing,
            after: {
              id: row.id,
              organizationId: row.organizationId,
              projectId: row.projectId,
              llmApiKeyId: row.llmApiKeyId,
              provider: row.provider,
              adapter: row.adapter,
              model: row.model,
              smallModel: row.smallModel,
            },
          },
          tx,
        );

        return row;
      });

      return serializeStoredConfig(saved);
    }),

  deleteOrganization: protectedOrganizationProcedure
    .input(z.object({ orgId: z.string() }))
    .mutation(async ({ ctx, input }) => {
      throwIfNoOrganizationAccess({
        session: ctx.session,
        organizationId: input.orgId,
        scope: "organization:update",
      });

      await ctx.prisma.$transaction(async (tx) => {
        const existing = await tx.inAppAgentModelConfig.findFirst({
          where: {
            organizationId: input.orgId,
            projectId: null,
          },
        });
        if (!existing) {
          return;
        }

        await tx.inAppAgentModelConfig.delete({
          where: { id: existing.id },
        });

        await auditLog(
          {
            session: ctx.session,
            resourceType: "inAppAgentModelConfig",
            resourceId: existing.id,
            action: "delete",
            before: existing,
          },
          tx,
        );
      });

      return { success: true };
    }),

  getProject: protectedProjectProcedure
    .input(z.object({ projectId: z.string() }))
    .query(async ({ ctx, input }) => {
      const canReadConnections = hasProjectAccess({
        session: ctx.session,
        projectId: input.projectId,
        scope: "llmApiKeys:read",
      });

      const project = await ctx.prisma.project.findFirst({
        where: { id: input.projectId, deletedAt: null },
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
        return {
          projectConfig: null,
          organizationConfig: null,
          effective: null,
          availableConnections: [] as SafeHaloConnectionOption[],
          aiFeaturesEnabled: false,
          instanceModelConfigured: Boolean(getInAppAgentModelConfig()),
        };
      }

      const [
        projectConfig,
        organizationConfig,
        effective,
        projectConnections,
        organizationConnections,
      ] = await Promise.all([
        ctx.prisma.inAppAgentModelConfig.findUnique({
          where: { projectId: project.id },
          include: {
            llmApiKey: {
              select: {
                id: true,
                provider: true,
                adapter: true,
                displaySecretKey: true,
                projectId: true,
                organizationId: true,
              },
            },
          },
        }),
        ctx.prisma.inAppAgentModelConfig.findFirst({
          where: {
            organizationId: project.orgId,
            projectId: null,
          },
          include: {
            llmApiKey: {
              select: {
                id: true,
                provider: true,
                adapter: true,
                displaySecretKey: true,
                projectId: true,
                organizationId: true,
              },
            },
          },
        }),
        evaluateInAppAgentAvailabilityForProject({
          prisma: ctx.prisma,
          projectId: project.id,
        }),
        canReadConnections
          ? ctx.prisma.llmApiKeys.findMany({
              where: { projectId: project.id },
              orderBy: { provider: "asc" },
              select: {
                id: true,
                provider: true,
                adapter: true,
                displaySecretKey: true,
                customModels: true,
                withDefaultModels: true,
              },
            })
          : Promise.resolve([]),
        canReadConnections
          ? ctx.prisma.llmApiKeys.findMany({
              where: {
                organizationId: project.orgId,
                projectId: null,
              },
              orderBy: { provider: "asc" },
              select: {
                id: true,
                provider: true,
                adapter: true,
                displaySecretKey: true,
                customModels: true,
                withDefaultModels: true,
              },
            })
          : Promise.resolve([]),
      ]);

      const availableConnections: SafeHaloConnectionOption[] = [
        ...projectConnections
          .filter((connection) => isHaloSupportedAdapter(connection.adapter))
          .map((connection) => ({
            ...connection,
            scope: "project" as const,
          })),
        ...organizationConnections
          .filter((connection) => isHaloSupportedAdapter(connection.adapter))
          .map((connection) => ({
            ...connection,
            scope: "organization" as const,
          })),
      ];

      return {
        projectConfig: serializeStoredConfig(projectConfig),
        organizationConfig: serializeStoredConfig(organizationConfig),
        effective,
        availableConnections,
        aiFeaturesEnabled: project.organization.aiFeaturesEnabled,
        instanceModelConfigured: Boolean(getInAppAgentModelConfig()),
      };
    }),

  testProject: protectedProjectProcedureWithoutTracing
    .input(UpsertProjectHaloModelConfigInputSchema)
    .mutation(async ({ ctx, input }) => {
      throwIfNoProjectAccess({
        session: ctx.session,
        projectId: input.projectId,
        scope: "llmApiKeys:create",
      });

      const result = await testHaloModelConnection({
        prisma: ctx.prisma,
        scope: {
          type: "project",
          projectId: input.projectId,
          organizationId: ctx.session.orgId,
        },
        llmApiKeyId: input.llmApiKeyId,
        model: input.model,
        smallModel: input.smallModel ?? null,
      });

      return {
        success: true,
        provider: result.provider,
        adapter: result.adapter,
        modelParams: result.modelParams,
      };
    }),

  upsertProject: protectedProjectProcedureWithoutTracing
    .input(UpsertProjectHaloModelConfigInputSchema)
    .mutation(async ({ ctx, input }) => {
      throwIfNoProjectAccess({
        session: ctx.session,
        projectId: input.projectId,
        scope: "llmApiKeys:create",
      });

      const { key, organizationId } = await validateHaloConnectionForScope({
        prisma: ctx.prisma,
        scope: {
          type: "project",
          projectId: input.projectId,
          organizationId: ctx.session.orgId,
        },
        llmApiKeyId: input.llmApiKeyId,
      });

      const probe = await testHaloModelConnection({
        prisma: ctx.prisma,
        scope: {
          type: "project",
          projectId: input.projectId,
          organizationId,
        },
        llmApiKeyId: input.llmApiKeyId,
        model: input.model,
        smallModel: input.smallModel ?? null,
      });

      const saved = await ctx.prisma.$transaction(async (tx) => {
        const existing = await tx.inAppAgentModelConfig.findUnique({
          where: { projectId: input.projectId },
        });

        const data = {
          organizationId,
          projectId: input.projectId,
          llmApiKeyId: key.id,
          provider: key.provider,
          adapter: key.adapter,
          model: input.model,
          smallModel: input.smallModel ?? null,
          modelParams: probe.modelParams,
          blockedAt: null,
          blockReason: null,
          blockMessage: null,
          updatedByUserId: ctx.session.user.id,
        };

        const row = existing
          ? await tx.inAppAgentModelConfig.update({
              where: { id: existing.id },
              data,
              include: {
                llmApiKey: {
                  select: {
                    id: true,
                    provider: true,
                    adapter: true,
                    displaySecretKey: true,
                    projectId: true,
                    organizationId: true,
                  },
                },
              },
            })
          : await tx.inAppAgentModelConfig.create({
              data: {
                ...data,
                createdByUserId: ctx.session.user.id,
              },
              include: {
                llmApiKey: {
                  select: {
                    id: true,
                    provider: true,
                    adapter: true,
                    displaySecretKey: true,
                    projectId: true,
                    organizationId: true,
                  },
                },
              },
            });

        await auditLog(
          {
            session: ctx.session,
            resourceType: "inAppAgentModelConfig",
            resourceId: row.id,
            action: existing ? "update" : "create",
            before: existing,
            after: {
              id: row.id,
              organizationId: row.organizationId,
              projectId: row.projectId,
              llmApiKeyId: row.llmApiKeyId,
              provider: row.provider,
              adapter: row.adapter,
              model: row.model,
              smallModel: row.smallModel,
            },
          },
          tx,
        );

        return row;
      });

      return serializeStoredConfig(saved);
    }),

  deleteProject: protectedProjectProcedure
    .input(z.object({ projectId: z.string() }))
    .mutation(async ({ ctx, input }) => {
      throwIfNoProjectAccess({
        session: ctx.session,
        projectId: input.projectId,
        scope: "llmApiKeys:create",
      });

      await ctx.prisma.$transaction(async (tx) => {
        const existing = await tx.inAppAgentModelConfig.findUnique({
          where: { projectId: input.projectId },
        });
        if (!existing) {
          return;
        }

        await tx.inAppAgentModelConfig.delete({
          where: { id: existing.id },
        });

        await auditLog(
          {
            session: ctx.session,
            resourceType: "inAppAgentModelConfig",
            resourceId: existing.id,
            action: "delete",
            before: existing,
          },
          tx,
        );
      });

      return { success: true };
    }),
});
