import { z } from "zod/v4";

import {
  GATEWAY_MCP_ACCESS_POLICY_MAX_BULK_DELETE,
  GATEWAY_MCP_ACCESS_POLICY_MAX_NAME_LENGTH,
} from "@/src/features/ai-gateway/constants/gatewayMcpAccessPolicies";
import {
  requireGatewayMcpAdmin,
  requireGatewayMcpRead,
} from "@/src/features/ai-gateway/server/gatewayAccess";
import { requireGroupsEntitlementIfAssigned } from "@/src/features/ai-gateway/server/gatewayTargetAssignments";
import { GatewayMcpAccessPolicyService } from "@/src/features/ai-gateway/server/mcp/accessPolicies/gatewayMcpAccessPolicyService";
import { createGatewayPolicyBulkTargetInput } from "@/src/features/ai-gateway/server/policies/gatewayPolicyService";
import { GatewayMcpAccessPolicyAssignmentsInputSchema } from "@/src/features/ai-gateway/types/gatewayMcpAccessPolicy";
import { GatewayMcpToolPatternsRequiredIncludeSchema } from "@/src/features/ai-gateway/types/gatewayMcpToolPatternsSchema";
import { hasOrganizationAccess } from "@/src/features/rbac/utils/checkOrganizationAccess";
import {
  createTRPCRouter,
  protectedOrganizationProcedure,
} from "@/src/server/api/trpc";

const organizationInput = z.object({ orgId: z.string() });
const policyIdInput = organizationInput.extend({ id: z.string() });
const offsetPaginatedOrganizationInput = organizationInput.extend({
  page: z.number().int().min(0).default(0),
  limit: z.number().int().min(1).max(100).default(50),
});

const policyNameSchema = z
  .string()
  .trim()
  .min(1, "Policies need a name")
  .max(GATEWAY_MCP_ACCESS_POLICY_MAX_NAME_LENGTH);

const bulkTargetInput = createGatewayPolicyBulkTargetInput(
  GATEWAY_MCP_ACCESS_POLICY_MAX_BULK_DELETE,
);

export const gatewayMcpAccessPolicyRouter = createTRPCRouter({
  list: protectedOrganizationProcedure
    .input(
      offsetPaginatedOrganizationInput.extend({
        searchQuery: z.string().trim().optional(),
      }),
    )
    .query(async ({ input, ctx }) => {
      requireGatewayMcpRead({ session: ctx.session, orgId: input.orgId });
      const canManageGateway = hasOrganizationAccess({
        session: ctx.session,
        organizationId: input.orgId,
        scope: "gateway:manage",
      });
      return new GatewayMcpAccessPolicyService(ctx.prisma).list({
        organizationId: input.orgId,
        searchQuery: input.searchQuery || undefined,
        page: input.page,
        limit: input.limit,
        viewer: { canManageGateway, userId: ctx.session.user.id },
      });
    }),

  listMatching: protectedOrganizationProcedure
    .input(
      organizationInput.extend({
        searchQuery: z.string().trim().optional(),
      }),
    )
    .query(async ({ input, ctx }) => {
      requireGatewayMcpRead({ session: ctx.session, orgId: input.orgId });
      return new GatewayMcpAccessPolicyService(ctx.prisma).listMatching({
        organizationId: input.orgId,
        searchQuery: input.searchQuery || undefined,
      });
    }),

  listCatalog: protectedOrganizationProcedure
    .input(organizationInput)
    .query(async ({ input, ctx }) => {
      requireGatewayMcpAdmin({ session: ctx.session, orgId: input.orgId });
      return new GatewayMcpAccessPolicyService(ctx.prisma).listCatalog({
        organizationId: input.orgId,
        userId: ctx.session.user.id,
      });
    }),

  create: protectedOrganizationProcedure
    .input(
      organizationInput.extend({
        name: policyNameSchema,
        patterns: GatewayMcpToolPatternsRequiredIncludeSchema,
        readOnlyOnly: z.boolean().default(false),
        assignments: GatewayMcpAccessPolicyAssignmentsInputSchema,
      }),
    )
    .mutation(async ({ input, ctx }) => {
      requireGatewayMcpAdmin({ session: ctx.session, orgId: input.orgId });
      requireGroupsEntitlementIfAssigned({
        sessionUser: ctx.session.user,
        orgId: input.orgId,
        assignments: input.assignments,
      });
      return new GatewayMcpAccessPolicyService(ctx.prisma).create({
        organizationId: input.orgId,
        name: input.name,
        patterns: input.patterns,
        readOnlyOnly: input.readOnlyOnly,
        assignments: input.assignments,
        session: ctx.session,
      });
    }),

  update: protectedOrganizationProcedure
    .input(
      policyIdInput.extend({
        name: policyNameSchema,
        patterns: GatewayMcpToolPatternsRequiredIncludeSchema,
        readOnlyOnly: z.boolean().default(false),
        expectedUpdatedAt: z.date().optional(),
        assignments: GatewayMcpAccessPolicyAssignmentsInputSchema,
      }),
    )
    .mutation(async ({ input, ctx }) => {
      requireGatewayMcpAdmin({ session: ctx.session, orgId: input.orgId });
      requireGroupsEntitlementIfAssigned({
        sessionUser: ctx.session.user,
        orgId: input.orgId,
        assignments: input.assignments,
      });
      return new GatewayMcpAccessPolicyService(ctx.prisma).update({
        organizationId: input.orgId,
        id: input.id,
        name: input.name,
        patterns: input.patterns,
        readOnlyOnly: input.readOnlyOnly,
        expectedUpdatedAt: input.expectedUpdatedAt,
        assignments: input.assignments,
        session: ctx.session,
      });
    }),

  setAssignments: protectedOrganizationProcedure
    .input(
      organizationInput.extend({
        target: bulkTargetInput,
        assignments: GatewayMcpAccessPolicyAssignmentsInputSchema,
      }),
    )
    .mutation(async ({ input, ctx }) => {
      requireGatewayMcpAdmin({ session: ctx.session, orgId: input.orgId });
      requireGroupsEntitlementIfAssigned({
        sessionUser: ctx.session.user,
        orgId: input.orgId,
        assignments: input.assignments,
      });
      return new GatewayMcpAccessPolicyService(
        ctx.prisma,
      ).setAssignmentsForMany({
        organizationId: input.orgId,
        target: input.target,
        assignments: input.assignments,
        session: ctx.session,
      });
    }),

  delete: protectedOrganizationProcedure
    .input(
      organizationInput.extend({
        target: bulkTargetInput,
      }),
    )
    .mutation(async ({ input, ctx }) => {
      requireGatewayMcpAdmin({ session: ctx.session, orgId: input.orgId });
      return new GatewayMcpAccessPolicyService(ctx.prisma).deleteMany({
        organizationId: input.orgId,
        target: input.target,
        session: ctx.session,
      });
    }),
});
