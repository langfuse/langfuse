import { z } from "zod/v4";

import { requireGatewayMcpAdmin } from "@/src/features/ai-gateway/server/gatewayAccess";
import { requireGroupsEntitlementIfAssigned } from "@/src/features/ai-gateway/server/gatewayTargetAssignments";
import { GatewayMcpAccessPolicyService } from "@/src/features/ai-gateway/server/mcp/accessPolicies/gatewayMcpAccessPolicyService";
import {
  createGatewayPolicyCrudProcedures,
  gatewayAccessPolicyAssignmentsInputSchema,
  gatewayPolicyIdInput,
  gatewayPolicyNameSchema,
  gatewayPolicyOrgInput,
} from "@/src/features/ai-gateway/server/policies/createGatewayPolicyCrudProcedures";
import { GatewayMcpToolPatternsRequiredIncludeSchema } from "@/src/features/ai-gateway/types/gatewayMcpToolPatternsSchema";
import {
  createTRPCRouter,
  protectedOrganizationProcedure,
} from "@/src/server/api/trpc";

export const gatewayMcpAccessPolicyRouter = createTRPCRouter({
  ...createGatewayPolicyCrudProcedures({
    requireListAccess: requireGatewayMcpAdmin,
    requireWriteAccess: requireGatewayMcpAdmin,
    getService: (prisma) => new GatewayMcpAccessPolicyService(prisma),
  }),

  listCatalog: protectedOrganizationProcedure
    .input(gatewayPolicyOrgInput)
    .query(async ({ input, ctx }) => {
      requireGatewayMcpAdmin({ session: ctx.session, orgId: input.orgId });
      return new GatewayMcpAccessPolicyService(ctx.prisma).listCatalog({
        organizationId: input.orgId,
        userId: ctx.session.user.id,
      });
    }),

  create: protectedOrganizationProcedure
    .input(
      gatewayPolicyOrgInput.extend({
        name: gatewayPolicyNameSchema,
        patterns: GatewayMcpToolPatternsRequiredIncludeSchema,
        readOnlyOnly: z.boolean().default(false),
        assignments: gatewayAccessPolicyAssignmentsInputSchema,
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
      gatewayPolicyIdInput.extend({
        name: gatewayPolicyNameSchema,
        patterns: GatewayMcpToolPatternsRequiredIncludeSchema,
        readOnlyOnly: z.boolean().default(false),
        expectedUpdatedAt: z.date().optional(),
        assignments: gatewayAccessPolicyAssignmentsInputSchema,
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
});
