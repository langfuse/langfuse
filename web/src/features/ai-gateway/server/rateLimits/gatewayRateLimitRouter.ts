import { z } from "zod/v4";

import { GATEWAY_GROUPS_ENTITLEMENT } from "@/src/features/ai-gateway/constants/gatewayGroupsEntitlement";
import {
  GATEWAY_RATE_LIMIT_MAX_BULK_DELETE,
  GATEWAY_RATE_LIMIT_MAX_NAME_LENGTH,
} from "@/src/features/ai-gateway/constants/gatewayRateLimits";
import { requireGatewayAdmin } from "@/src/features/ai-gateway/server/gatewayAccess";
import { requireGroupsEntitlementIfAssigned } from "@/src/features/ai-gateway/server/gatewayTargetAssignments";
import { GatewayRateLimitService } from "@/src/features/ai-gateway/server/rateLimits/gatewayRateLimitService";
import {
  GatewayRateLimitAssignmentsInputSchema,
  GatewayRateLimitCallerScopeSchema,
  GatewayRateLimitModelScopeSchema,
  GatewayRateLimitPatternsSchema,
  GatewayRateLimitRpmSchema,
} from "@/src/features/ai-gateway/types/gatewayRateLimit";
import { throwIfNoEntitlement } from "@/src/features/entitlements/server/hasEntitlement";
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
  .min(1, "Rate limits need a name")
  .max(GATEWAY_RATE_LIMIT_MAX_NAME_LENGTH);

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

export const gatewayRateLimitRouter = createTRPCRouter({
  list: protectedOrganizationProcedure
    .input(
      offsetPaginatedOrganizationInput.extend({
        searchQuery: z.string().trim().optional(),
      }),
    )
    .query(async ({ input, ctx }) => {
      requireGatewayAdmin({ session: ctx.session, orgId: input.orgId });
      return new GatewayRateLimitService(ctx.prisma).list({
        organizationId: input.orgId,
        searchQuery: input.searchQuery || undefined,
        page: input.page,
        limit: input.limit,
        viewer: { canManageGateway: true, userId: ctx.session.user.id },
      });
    }),

  listMatching: protectedOrganizationProcedure
    .input(
      organizationInput.extend({
        searchQuery: z.string().trim().optional(),
      }),
    )
    .query(async ({ input, ctx }) => {
      requireGatewayAdmin({ session: ctx.session, orgId: input.orgId });
      return new GatewayRateLimitService(ctx.prisma).listMatching({
        organizationId: input.orgId,
        searchQuery: input.searchQuery || undefined,
      });
    }),

  create: protectedOrganizationProcedure
    .input(
      organizationInput.extend({
        name: policyNameSchema,
        requestsPerMinute: GatewayRateLimitRpmSchema,
        modelPatterns: GatewayRateLimitPatternsSchema.default([]),
        callerScope: GatewayRateLimitCallerScopeSchema,
        modelScope: GatewayRateLimitModelScopeSchema,
        assignments: GatewayRateLimitAssignmentsInputSchema,
      }),
    )
    .mutation(async ({ input, ctx }) => {
      requireGatewayAdmin({ session: ctx.session, orgId: input.orgId });
      requireGroupsEntitlementIfAssigned({
        sessionUser: ctx.session.user,
        orgId: input.orgId,
        assignments: input.assignments,
      });
      if (input.callerScope === "per_group") {
        throwIfNoEntitlement({
          entitlement: GATEWAY_GROUPS_ENTITLEMENT,
          sessionUser: ctx.session.user,
          orgId: input.orgId,
        });
      }
      return new GatewayRateLimitService(ctx.prisma).create({
        organizationId: input.orgId,
        name: input.name,
        requestsPerMinute: input.requestsPerMinute,
        modelPatterns: input.modelPatterns,
        callerScope: input.callerScope,
        modelScope: input.modelScope,
        assignments: input.assignments,
        session: ctx.session,
      });
    }),

  update: protectedOrganizationProcedure
    .input(
      policyIdInput.extend({
        name: policyNameSchema,
        requestsPerMinute: GatewayRateLimitRpmSchema,
        modelPatterns: GatewayRateLimitPatternsSchema.default([]),
        callerScope: GatewayRateLimitCallerScopeSchema,
        modelScope: GatewayRateLimitModelScopeSchema,
        expectedUpdatedAt: z.date().optional(),
        assignments: GatewayRateLimitAssignmentsInputSchema,
      }),
    )
    .mutation(async ({ input, ctx }) => {
      requireGatewayAdmin({ session: ctx.session, orgId: input.orgId });
      requireGroupsEntitlementIfAssigned({
        sessionUser: ctx.session.user,
        orgId: input.orgId,
        assignments: input.assignments,
      });
      if (input.callerScope === "per_group") {
        throwIfNoEntitlement({
          entitlement: GATEWAY_GROUPS_ENTITLEMENT,
          sessionUser: ctx.session.user,
          orgId: input.orgId,
        });
      }
      return new GatewayRateLimitService(ctx.prisma).update({
        organizationId: input.orgId,
        id: input.id,
        name: input.name,
        requestsPerMinute: input.requestsPerMinute,
        modelPatterns: input.modelPatterns,
        callerScope: input.callerScope,
        modelScope: input.modelScope,
        expectedUpdatedAt: input.expectedUpdatedAt,
        assignments: input.assignments,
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
    .mutation(async ({ input, ctx }) => {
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
    .input(
      organizationInput.extend({
        target: bulkTargetInput,
      }),
    )
    .mutation(async ({ input, ctx }) => {
      requireGatewayAdmin({ session: ctx.session, orgId: input.orgId });
      return new GatewayRateLimitService(ctx.prisma).deleteMany({
        organizationId: input.orgId,
        target: input.target,
        session: ctx.session,
      });
    }),
});
