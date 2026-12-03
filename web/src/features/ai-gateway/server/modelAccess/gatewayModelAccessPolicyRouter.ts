import { z } from "zod/v4";

import { GATEWAY_GROUPS_ENTITLEMENT } from "@/src/features/ai-gateway/constants/gatewayGroupsEntitlement";
import {
  GATEWAY_MODEL_ACCESS_POLICY_MAX_BULK_DELETE,
  GATEWAY_MODEL_ACCESS_POLICY_MAX_NAME_LENGTH,
} from "@/src/features/ai-gateway/constants/gatewayModelAccessPolicies";
import {
  requireGatewayAdmin,
  requireGatewayRead,
} from "@/src/features/ai-gateway/server/gatewayAccess";
import { GatewayModelAccessPolicyService } from "@/src/features/ai-gateway/server/modelAccess/gatewayModelAccessPolicyService";
import {
  GatewayDefaultModelAccessPolicyPatternsSchema,
  GatewayModelAccessPolicyAssignmentsInputSchema,
  GatewayModelAccessPolicyPatternsSchema,
} from "@/src/features/ai-gateway/types/gatewayModelAccessPolicy";
import { throwIfNoEntitlement } from "@/src/features/entitlements/server/hasEntitlement";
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
  .max(GATEWAY_MODEL_ACCESS_POLICY_MAX_NAME_LENGTH);

const bulkTargetInput = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("ids"),
    ids: z
      .array(z.string().min(1))
      .min(1)
      .max(GATEWAY_MODEL_ACCESS_POLICY_MAX_BULK_DELETE),
  }),
  z.object({
    type: z.literal("matching"),
    searchQuery: z.string().trim().optional(),
  }),
]);

export const gatewayModelAccessPolicyRouter = createTRPCRouter({
  list: protectedOrganizationProcedure
    .input(
      offsetPaginatedOrganizationInput.extend({
        searchQuery: z.string().trim().optional(),
      }),
    )
    .query(async ({ input, ctx }) => {
      requireGatewayRead({ session: ctx.session, orgId: input.orgId });
      const canManageGateway = hasOrganizationAccess({
        session: ctx.session,
        organizationId: input.orgId,
        scope: "gateway:manage",
      });
      return new GatewayModelAccessPolicyService(ctx.prisma).list({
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
      requireGatewayRead({ session: ctx.session, orgId: input.orgId });
      return new GatewayModelAccessPolicyService(ctx.prisma).listMatchingCustom(
        {
          organizationId: input.orgId,
          searchQuery: input.searchQuery || undefined,
        },
      );
    }),

  getEffectiveForViewer: protectedOrganizationProcedure
    .input(organizationInput)
    .query(async ({ input, ctx }) => {
      requireGatewayRead({ session: ctx.session, orgId: input.orgId });
      return new GatewayModelAccessPolicyService(ctx.prisma).resolveForKey({
        organizationId: input.orgId,
        userId: ctx.session.user.id,
      });
    }),

  getOrgEffective: protectedOrganizationProcedure
    .input(organizationInput)
    .query(async ({ input, ctx }) => {
      requireGatewayAdmin({ session: ctx.session, orgId: input.orgId });
      return new GatewayModelAccessPolicyService(
        ctx.prisma,
      ).resolveOrgEffective(input.orgId);
    }),

  setConnectionUnpricedModelsDisabled: protectedOrganizationProcedure
    .input(
      organizationInput.extend({
        connectionId: z.string().min(1),
        unpricedModels: z.array(z.string().trim().min(1).max(500)).max(10_000),
        disable: z.boolean(),
      }),
    )
    .mutation(async ({ input, ctx }) => {
      requireGatewayAdmin({ session: ctx.session, orgId: input.orgId });
      return new GatewayModelAccessPolicyService(
        ctx.prisma,
      ).setConnectionUnpricedModelsDisabled({
        organizationId: input.orgId,
        connectionId: input.connectionId,
        unpricedModels: input.unpricedModels,
        disable: input.disable,
        session: ctx.session,
      });
    }),

  updateDefault: protectedOrganizationProcedure
    .input(
      organizationInput.extend({
        allowedModels: GatewayDefaultModelAccessPolicyPatternsSchema,
      }),
    )
    .mutation(async ({ input, ctx }) => {
      requireGatewayAdmin({ session: ctx.session, orgId: input.orgId });
      return new GatewayModelAccessPolicyService(ctx.prisma).updateDefault({
        organizationId: input.orgId,
        allowedModels: input.allowedModels,
        session: ctx.session,
      });
    }),

  create: protectedOrganizationProcedure
    .input(
      organizationInput.extend({
        name: policyNameSchema,
        allowedModels: GatewayModelAccessPolicyPatternsSchema,
        assignments: GatewayModelAccessPolicyAssignmentsInputSchema,
      }),
    )
    .mutation(async ({ input, ctx }) => {
      requireGatewayAdmin({ session: ctx.session, orgId: input.orgId });
      requireGroupsEntitlementIfAssigned({
        sessionUser: ctx.session.user,
        orgId: input.orgId,
        assignments: input.assignments,
      });
      return new GatewayModelAccessPolicyService(ctx.prisma).create({
        organizationId: input.orgId,
        name: input.name,
        allowedModels: input.allowedModels,
        assignments: input.assignments,
        session: ctx.session,
      });
    }),

  update: protectedOrganizationProcedure
    .input(
      policyIdInput.extend({
        name: policyNameSchema,
        allowedModels: GatewayModelAccessPolicyPatternsSchema,
        assignments: GatewayModelAccessPolicyAssignmentsInputSchema,
      }),
    )
    .mutation(async ({ input, ctx }) => {
      requireGatewayAdmin({ session: ctx.session, orgId: input.orgId });
      requireGroupsEntitlementIfAssigned({
        sessionUser: ctx.session.user,
        orgId: input.orgId,
        assignments: input.assignments,
      });
      return new GatewayModelAccessPolicyService(ctx.prisma).update({
        organizationId: input.orgId,
        id: input.id,
        name: input.name,
        allowedModels: input.allowedModels,
        assignments: input.assignments,
        session: ctx.session,
      });
    }),

  setAssignments: protectedOrganizationProcedure
    .input(
      organizationInput.extend({
        target: bulkTargetInput,
        assignments: GatewayModelAccessPolicyAssignmentsInputSchema,
      }),
    )
    .mutation(async ({ input, ctx }) => {
      requireGatewayAdmin({ session: ctx.session, orgId: input.orgId });
      requireGroupsEntitlementIfAssigned({
        sessionUser: ctx.session.user,
        orgId: input.orgId,
        assignments: input.assignments,
      });
      return new GatewayModelAccessPolicyService(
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
      requireGatewayAdmin({ session: ctx.session, orgId: input.orgId });
      return new GatewayModelAccessPolicyService(ctx.prisma).deleteMany({
        organizationId: input.orgId,
        target: input.target,
        session: ctx.session,
      });
    }),
});

function requireGroupsEntitlementIfAssigned(params: {
  sessionUser: Parameters<typeof throwIfNoEntitlement>[0]["sessionUser"];
  orgId: string;
  assignments: readonly { scope: string }[];
}) {
  if (params.assignments.some((assignment) => assignment.scope === "GROUP")) {
    throwIfNoEntitlement({
      entitlement: GATEWAY_GROUPS_ENTITLEMENT,
      sessionUser: params.sessionUser,
      orgId: params.orgId,
    });
  }
}
