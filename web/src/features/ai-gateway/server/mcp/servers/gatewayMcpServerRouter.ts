import { z } from "zod/v4";

import {
  GATEWAY_MCP_SERVER_MAX_PER_ORGANIZATION,
  GATEWAY_MCP_USER_CREDENTIAL_REVOKE_BATCH_SIZE,
  GATEWAY_MCP_VIRTUAL_MAX_SOURCES,
  GATEWAY_MCP_VIRTUAL_SELECTABLE_SOURCES_DEFAULT_LIMIT,
  GATEWAY_MCP_VIRTUAL_SELECTABLE_SOURCES_MAX_LIMIT,
} from "@/src/features/ai-gateway/constants/gatewayMcpServers";
import {
  requireGatewayMcpAdmin,
  requireGatewayMcpInvoke,
  requireGatewayMcpRead,
} from "@/src/features/ai-gateway/server/gatewayAccess";
import { GatewayMcpCredentialService } from "@/src/features/ai-gateway/server/mcp/servers/gatewayMcpCredentialService";
import { GatewayMcpServerService } from "@/src/features/ai-gateway/server/mcp/servers/gatewayMcpServerService";
import { GatewayMcpToolCatalogService } from "@/src/features/ai-gateway/server/mcp/servers/gatewayMcpToolCatalogService";
import { throwIfGatewayMcpOAuthRateLimited } from "@/src/features/ai-gateway/server/resolve/gatewayRateLimit";
import {
  GatewayMcpAuthHeaderValueSchema,
  GatewayMcpCapabilitySchema,
  GatewayMcpServerAuthInputSchema,
  GatewayMcpServerNameSchema,
  GatewayMcpServerTypeSchema,
  GatewayMcpServerUrlSchema,
  GatewayMcpVirtualInstructionsSchema,
  GatewayMcpVirtualServerCreateSourcesInputSchema,
  GatewayMcpVirtualServerSourcesInputSchema,
} from "@/src/features/ai-gateway/types/gatewayMcpServer";
import { hasOrganizationAccess } from "@/src/features/rbac/utils/checkOrganizationAccess";
import {
  createTRPCRouter,
  protectedOrganizationProcedure,
} from "@/src/server/api/trpc";

const organizationInput = z.object({ orgId: z.string() });
const mcpServerIdInput = organizationInput.extend({ id: z.string() });
const MIN_TIME_SERIES_TIMESTAMP = new Date("1970-01-01T00:00:00.000Z");
const MAX_TIME_SERIES_TIMESTAMP = new Date("2100-01-01T00:00:00.000Z");
const offsetPaginatedOrganizationInput = organizationInput.extend({
  page: z.number().int().min(0).default(0),
  limit: z
    .number()
    .int()
    .min(1)
    .max(GATEWAY_MCP_SERVER_MAX_PER_ORGANIZATION)
    .default(50),
});

export const gatewayMcpServerRouter = createTRPCRouter({
  list: protectedOrganizationProcedure
    .input(
      offsetPaginatedOrganizationInput.extend({
        type: GatewayMcpServerTypeSchema.optional(),
        searchQuery: z.string().trim().optional(),
      }),
    )
    .query(async ({ input, ctx }) => {
      requireGatewayMcpRead({ session: ctx.session, orgId: input.orgId });
      return new GatewayMcpServerService(ctx.prisma).list({
        organizationId: input.orgId,
        type: input.type,
        userId: ctx.session.user.id,
        searchQuery: input.searchQuery || undefined,
        page: input.page,
        limit: input.limit,
      });
    }),

  listSelectableSources: protectedOrganizationProcedure
    .input(
      organizationInput.extend({
        searchQuery: z.string().trim().optional(),
        excludeIds: z
          .array(z.string().min(1))
          .max(GATEWAY_MCP_VIRTUAL_MAX_SOURCES)
          .optional(),
        limit: z
          .number()
          .int()
          .min(1)
          .max(GATEWAY_MCP_VIRTUAL_SELECTABLE_SOURCES_MAX_LIMIT)
          .default(GATEWAY_MCP_VIRTUAL_SELECTABLE_SOURCES_DEFAULT_LIMIT),
      }),
    )
    .query(async ({ input, ctx }) => {
      requireGatewayMcpRead({ session: ctx.session, orgId: input.orgId });
      return new GatewayMcpServerService(ctx.prisma).listSelectableSources({
        organizationId: input.orgId,
        userId: ctx.session.user.id,
        searchQuery: input.searchQuery || undefined,
        excludeIds: input.excludeIds,
        limit: input.limit,
      });
    }),

  getById: protectedOrganizationProcedure
    .input(mcpServerIdInput)
    .query(async ({ input, ctx }) => {
      requireGatewayMcpRead({ session: ctx.session, orgId: input.orgId });
      return new GatewayMcpServerService(ctx.prisma).getById({
        organizationId: input.orgId,
        id: input.id,
        userId: ctx.session.user.id,
      });
    }),

  create: protectedOrganizationProcedure
    .input(
      organizationInput.extend({
        name: GatewayMcpServerNameSchema,
        url: GatewayMcpServerUrlSchema,
        auth: GatewayMcpServerAuthInputSchema.default({ type: "NONE" }),
        disabledCapabilities: z.array(GatewayMcpCapabilitySchema).optional(),
      }),
    )
    .mutation(async ({ input, ctx }) => {
      requireGatewayMcpAdmin({ session: ctx.session, orgId: input.orgId });
      return new GatewayMcpServerService(ctx.prisma).create({
        organizationId: input.orgId,
        name: input.name,
        url: input.url,
        auth: input.auth,
        disabledCapabilities: input.disabledCapabilities,
        session: ctx.session,
      });
    }),

  update: protectedOrganizationProcedure
    .input(
      mcpServerIdInput.extend({
        auth: GatewayMcpServerAuthInputSchema.optional(),
        disabledCapabilities: z.array(GatewayMcpCapabilitySchema).optional(),
      }),
    )
    .mutation(async ({ input, ctx }) => {
      requireGatewayMcpAdmin({ session: ctx.session, orgId: input.orgId });
      return new GatewayMcpServerService(ctx.prisma).update({
        organizationId: input.orgId,
        id: input.id,
        auth: input.auth,
        disabledCapabilities: input.disabledCapabilities,
        session: ctx.session,
      });
    }),

  createVirtual: protectedOrganizationProcedure
    .input(
      organizationInput.extend({
        name: GatewayMcpServerNameSchema,
        instructions: GatewayMcpVirtualInstructionsSchema.nullish(),
        sources: GatewayMcpVirtualServerCreateSourcesInputSchema,
      }),
    )
    .mutation(async ({ input, ctx }) => {
      requireGatewayMcpAdmin({ session: ctx.session, orgId: input.orgId });
      return new GatewayMcpServerService(ctx.prisma).createVirtual({
        organizationId: input.orgId,
        name: input.name,
        instructions: input.instructions,
        sources: input.sources,
        session: ctx.session,
      });
    }),

  updateVirtual: protectedOrganizationProcedure
    .input(
      mcpServerIdInput.extend({
        instructions: GatewayMcpVirtualInstructionsSchema.nullish(),
        sources: GatewayMcpVirtualServerSourcesInputSchema.optional(),
      }),
    )
    .mutation(async ({ input, ctx }) => {
      requireGatewayMcpAdmin({ session: ctx.session, orgId: input.orgId });
      return new GatewayMcpServerService(ctx.prisma).updateVirtual({
        organizationId: input.orgId,
        id: input.id,
        instructions: input.instructions,
        sources: input.sources,
        session: ctx.session,
      });
    }),

  delete: protectedOrganizationProcedure
    .input(mcpServerIdInput)
    .mutation(async ({ input, ctx }) => {
      requireGatewayMcpAdmin({ session: ctx.session, orgId: input.orgId });
      return new GatewayMcpServerService(ctx.prisma).delete({
        organizationId: input.orgId,
        id: input.id,
        session: ctx.session,
      });
    }),

  setUserCredential: protectedOrganizationProcedure
    .input(
      mcpServerIdInput.extend({
        apiKey: GatewayMcpAuthHeaderValueSchema,
      }),
    )
    .mutation(async ({ input, ctx }) => {
      requireGatewayMcpInvoke({ session: ctx.session, orgId: input.orgId });
      await throwIfGatewayMcpOAuthRateLimited({
        session: ctx.session,
        orgId: input.orgId,
      });
      return new GatewayMcpCredentialService(ctx.prisma).setUserCredential({
        organizationId: input.orgId,
        serverId: input.id,
        apiKey: input.apiKey,
        session: ctx.session,
      });
    }),

  deleteUserCredential: protectedOrganizationProcedure
    .input(mcpServerIdInput)
    .mutation(async ({ input, ctx }) => {
      requireGatewayMcpInvoke({ session: ctx.session, orgId: input.orgId });
      return new GatewayMcpCredentialService(ctx.prisma).deleteUserCredential({
        organizationId: input.orgId,
        serverId: input.id,
        session: ctx.session,
      });
    }),

  listUserCredentials: protectedOrganizationProcedure
    .input(
      mcpServerIdInput.extend({
        searchQuery: z.string().trim().optional(),
        page: z.number().int().min(0).default(0),
        limit: z
          .number()
          .int()
          .min(1)
          .max(GATEWAY_MCP_USER_CREDENTIAL_REVOKE_BATCH_SIZE)
          .default(50),
      }),
    )
    .query(async ({ input, ctx }) => {
      requireGatewayMcpAdmin({ session: ctx.session, orgId: input.orgId });
      return new GatewayMcpCredentialService(ctx.prisma).listUserCredentials({
        organizationId: input.orgId,
        serverId: input.id,
        searchQuery: input.searchQuery || undefined,
        page: input.page,
        limit: input.limit,
      });
    }),

  revokeUserCredentials: protectedOrganizationProcedure
    .input(
      mcpServerIdInput.extend({
        userIds: z
          .array(z.string().min(1))
          .min(1)
          .max(GATEWAY_MCP_USER_CREDENTIAL_REVOKE_BATCH_SIZE),
      }),
    )
    .mutation(async ({ input, ctx }) => {
      requireGatewayMcpAdmin({ session: ctx.session, orgId: input.orgId });
      return new GatewayMcpCredentialService(ctx.prisma).revokeUserCredentials({
        organizationId: input.orgId,
        serverId: input.id,
        userIds: input.userIds,
        session: ctx.session,
      });
    }),

  listTools: protectedOrganizationProcedure
    .input(mcpServerIdInput)
    .query(async ({ input, ctx }) => {
      requireGatewayMcpRead({ session: ctx.session, orgId: input.orgId });
      return new GatewayMcpToolCatalogService(ctx.prisma).listTools({
        organizationId: input.orgId,
        serverId: input.id,
        userId: ctx.session.user.id,
        canManage: hasOrganizationAccess({
          session: ctx.session,
          organizationId: input.orgId,
          scope: "gateway:manage",
        }),
        canInvoke: hasOrganizationAccess({
          session: ctx.session,
          organizationId: input.orgId,
          scope: "gateway:invoke",
        }),
      });
    }),

  refreshTools: protectedOrganizationProcedure
    .input(mcpServerIdInput)
    .mutation(async ({ input, ctx }) => {
      requireGatewayMcpInvoke({ session: ctx.session, orgId: input.orgId });
      await throwIfGatewayMcpOAuthRateLimited({
        session: ctx.session,
        orgId: input.orgId,
      });
      return new GatewayMcpToolCatalogService(ctx.prisma).listTools({
        organizationId: input.orgId,
        serverId: input.id,
        userId: ctx.session.user.id,
        forceRefresh: true,
        canManage: hasOrganizationAccess({
          session: ctx.session,
          organizationId: input.orgId,
          scope: "gateway:manage",
        }),
        canInvoke: true,
        authorize: (server) => {
          if (
            server.authType !== "API_KEY_USER" &&
            server.authType !== "OAUTH_USER"
          ) {
            requireGatewayMcpAdmin({
              session: ctx.session,
              orgId: input.orgId,
            });
          }
        },
      });
    }),

  listMatching: protectedOrganizationProcedure
    .input(
      organizationInput.extend({
        type: GatewayMcpServerTypeSchema.optional(),
        searchQuery: z.string().trim().optional(),
      }),
    )
    .query(async ({ input, ctx }) => {
      requireGatewayMcpRead({ session: ctx.session, orgId: input.orgId });
      return new GatewayMcpServerService(ctx.prisma).listMatching({
        organizationId: input.orgId,
        type: input.type,
        searchQuery: input.searchQuery || undefined,
      });
    }),

  getCallsTimeSeries: protectedOrganizationProcedure
    .input(
      organizationInput
        .extend({
          fromTimestamp: z
            .date()
            .min(MIN_TIME_SERIES_TIMESTAMP)
            .max(MAX_TIME_SERIES_TIMESTAMP),
          toTimestamp: z
            .date()
            .min(MIN_TIME_SERIES_TIMESTAMP)
            .max(MAX_TIME_SERIES_TIMESTAMP),
          granularity: z.enum(["day", "week", "month"]),
          type: GatewayMcpServerTypeSchema.optional(),
          selection: z
            .discriminatedUnion("type", [
              z.object({
                type: z.literal("ids"),
                ids: z
                  .array(z.string().min(1))
                  .max(GATEWAY_MCP_SERVER_MAX_PER_ORGANIZATION),
              }),
              z.object({
                type: z.literal("matching"),
                searchQuery: z.string().trim().optional(),
              }),
            ])
            .optional(),
        })
        .refine(
          ({ fromTimestamp, toTimestamp }) => fromTimestamp <= toTimestamp,
          "fromTimestamp must be before or equal to toTimestamp",
        ),
    )
    .query(async ({ input, ctx }) => {
      requireGatewayMcpRead({ session: ctx.session, orgId: input.orgId });
      return new GatewayMcpServerService(ctx.prisma).getCallsTimeSeries({
        organizationId: input.orgId,
        fromTimestamp: input.fromTimestamp,
        toTimestamp: input.toTimestamp,
        granularity: input.granularity,
        type: input.type,
        selection: input.selection,
      });
    }),
});
