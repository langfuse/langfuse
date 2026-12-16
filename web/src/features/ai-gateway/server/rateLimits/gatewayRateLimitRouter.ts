import { z } from "zod/v4";

import { GATEWAY_GROUPS_ENTITLEMENT } from "@/src/features/ai-gateway/constants/gatewayGroupsEntitlement";
import { GATEWAY_RATE_LIMIT_MAX_BULK_DELETE } from "@/src/features/ai-gateway/constants/gatewayRateLimits";
import { requireGatewayAdmin } from "@/src/features/ai-gateway/server/gatewayAccess";
import { requireGroupsEntitlementIfAssigned } from "@/src/features/ai-gateway/server/gatewayTargetAssignments";
import { GatewayRateLimitService } from "@/src/features/ai-gateway/server/rateLimits/gatewayRateLimitService";
import { GatewayModelPatternsSchema } from "@/src/features/ai-gateway/types/gatewayModelPatternsSchema";
import {
  GatewayRateLimitAssignmentsInputSchema,
  GatewayRateLimitCallerScopeSchema,
  GatewayRateLimitModelScopeSchema,
  GatewayRateLimitNameSchema,
  GatewayRateLimitRpmSchema,
} from "@/src/features/ai-gateway/types/gatewayRateLimit";
import { throwIfNoEntitlement } from "@/src/features/entitlements/server/hasEntitlement";
import {
  createTRPCRouter,
  protectedOrganizationProcedure,
} from "@/src/server/api/trpc";

const organizationInput = z.object({ orgId: z.string() });

const rateLimitWriteFields = {
  name: GatewayRateLimitNameSchema,
  requestsPerMinute: GatewayRateLimitRpmSchema,
  modelPatterns: GatewayModelPatternsSchema.default([]),
  callerScope: GatewayRateLimitCallerScopeSchema,
  modelScope: GatewayRateLimitModelScopeSchema,
  assignments: GatewayRateLimitAssignmentsInputSchema,
};

const bulkTargetInput = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("ids"),
    ids: z
      .array(z.string().min(1))
      .min(1)
      .max(GATEWAY_RATE_LIMIT_MAX_BULK_DELETE),
  }),
  z.object({
    type: z.literal("matching"),
    searchQuery: z.string().trim().optional(),
  }),
]);

function requireRateLimitGroupsEntitlement(params: {
  sessionUser: Parameters<typeof throwIfNoEntitlement>[0]["sessionUser"];
  orgId: string;
  callerScope: z.infer<typeof GatewayRateLimitCallerScopeSchema>;
  assignments: readonly { scope: string }[];
}) {
  requireGroupsEntitlementIfAssigned(params);
  if (params.callerScope === "per_group") {
    throwIfNoEntitlement({
      entitlement: GATEWAY_GROUPS_ENTITLEMENT,
      sessionUser: params.sessionUser,
      orgId: params.orgId,
    });
  }
}

export const gatewayRateLimitRouter = createTRPCRouter({
  list: protectedOrganizationProcedure
    .input(
      organizationInput.extend({
        page: z.number().int().min(0).default(0),
        limit: z.number().int().min(1).max(100).default(50),
        searchQuery: z.string().trim().optional(),
      }),
    )
    .query(({ input, ctx }) => {
      requireGatewayAdmin({ session: ctx.session, orgId: input.orgId });
      return new GatewayRateLimitService(ctx.prisma).list({
        organizationId: input.orgId,
        searchQuery: input.searchQuery || undefined,
        page: input.page,
        limit: input.limit,
        viewer: { canManageGateway: true, userId: ctx.session.user.id },
      });
    }),

  create: protectedOrganizationProcedure
    .input(organizationInput.extend(rateLimitWriteFields))
    .mutation(({ input, ctx }) => {
      requireGatewayAdmin({ session: ctx.session, orgId: input.orgId });
      requireRateLimitGroupsEntitlement({
        sessionUser: ctx.session.user,
        orgId: input.orgId,
        callerScope: input.callerScope,
        assignments: input.assignments,
      });
      return new GatewayRateLimitService(ctx.prisma).create({
        ...input,
        organizationId: input.orgId,
        session: ctx.session,
      });
    }),

  update: protectedOrganizationProcedure
    .input(
      organizationInput.extend({
        id: z.string(),
        ...rateLimitWriteFields,
        expectedUpdatedAt: z.date().optional(),
      }),
    )
    .mutation(({ input, ctx }) => {
      requireGatewayAdmin({ session: ctx.session, orgId: input.orgId });
      requireRateLimitGroupsEntitlement({
        sessionUser: ctx.session.user,
        orgId: input.orgId,
        callerScope: input.callerScope,
        assignments: input.assignments,
      });
      return new GatewayRateLimitService(ctx.prisma).update({
        ...input,
        organizationId: input.orgId,
        session: ctx.session,
      });
    }),

  setAssignments: protectedOrganizationProcedure
    .input(
      organizationInput.extend({
        target: bulkTargetInput,
        assignments: GatewayRateLimitAssignmentsInputSchema,
      }),
    )
    .mutation(({ input, ctx }) => {
      requireGatewayAdmin({ session: ctx.session, orgId: input.orgId });
      requireGroupsEntitlementIfAssigned({
        sessionUser: ctx.session.user,
        orgId: input.orgId,
        assignments: input.assignments,
      });
      return new GatewayRateLimitService(ctx.prisma).setAssignmentsForMany({
        organizationId: input.orgId,
        target: input.target,
        assignments: input.assignments,
        session: ctx.session,
      });
    }),

  delete: protectedOrganizationProcedure
    .input(organizationInput.extend({ target: bulkTargetInput }))
    .mutation(({ input, ctx }) => {
      requireGatewayAdmin({ session: ctx.session, orgId: input.orgId });
      return new GatewayRateLimitService(ctx.prisma).deleteMany({
        organizationId: input.orgId,
        target: input.target,
        session: ctx.session,
      });
    }),
});
