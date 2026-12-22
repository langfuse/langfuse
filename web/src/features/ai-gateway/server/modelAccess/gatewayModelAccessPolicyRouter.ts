import { findOrganizationModelPrices } from "@langfuse/shared/src/server";
import { z } from "zod/v4";

import { GATEWAY_GROUPS_ENTITLEMENT } from "@/src/features/ai-gateway/constants/gatewayGroupsEntitlement";
import { GATEWAY_MODEL_PRICES_BATCH_LIMIT } from "@/src/features/ai-gateway/constants/gatewayModelPrices";
import {
  requireGatewayAdmin,
  requireGatewayRead,
} from "@/src/features/ai-gateway/server/gatewayAccess";
import { requireGroupsEntitlementIfAssigned } from "@/src/features/ai-gateway/server/gatewayTargetAssignments";
import { GatewayModelAccessPolicyService } from "@/src/features/ai-gateway/server/modelAccess/gatewayModelAccessPolicyService";
import {
  createGatewayPolicyCrudProcedures,
  gatewayAccessPolicyAssignmentsInputSchema,
  gatewayPolicyIdInput,
  gatewayPolicyNameSchema,
  gatewayPolicyOrgInput,
} from "@/src/features/ai-gateway/server/policies/createGatewayPolicyCrudProcedures";
import { GatewayReasoningLevelSchema } from "@/src/features/ai-gateway/types/gatewayModelAccessPolicy";
import { GatewayModelPatternsRequiredIncludeSchema } from "@/src/features/ai-gateway/types/gatewayModelPatternsSchema";
import { hasEntitlement } from "@/src/features/entitlements/server/hasEntitlement";
import {
  createTRPCRouter,
  protectedOrganizationProcedure,
} from "@/src/server/api/trpc";

export const gatewayModelAccessPolicyRouter = createTRPCRouter({
  ...createGatewayPolicyCrudProcedures({
    requireListAccess: requireGatewayRead,
    requireWriteAccess: requireGatewayAdmin,
    getService: (prisma) => new GatewayModelAccessPolicyService(prisma),
  }),

  listMatching: protectedOrganizationProcedure
    .input(
      gatewayPolicyOrgInput.extend({
        searchQuery: z.string().trim().optional(),
      }),
    )
    .query(async ({ input, ctx }) => {
      requireGatewayRead({ session: ctx.session, orgId: input.orgId });
      return new GatewayModelAccessPolicyService(ctx.prisma).listMatching({
        organizationId: input.orgId,
        searchQuery: input.searchQuery || undefined,
      });
    }),

  getEffectiveForViewer: protectedOrganizationProcedure
    .input(gatewayPolicyOrgInput)
    .query(async ({ input, ctx }) => {
      requireGatewayRead({ session: ctx.session, orgId: input.orgId });
      return new GatewayModelAccessPolicyService(ctx.prisma).resolveForKey({
        organizationId: input.orgId,
        userId: ctx.session.user.id,
        includeGroups: Boolean(
          hasEntitlement({
            entitlement: GATEWAY_GROUPS_ENTITLEMENT,
            sessionUser: ctx.session.user,
            orgId: input.orgId,
          }),
        ),
      });
    }),

  getOrgEffective: protectedOrganizationProcedure
    .input(gatewayPolicyOrgInput)
    .query(async ({ input, ctx }) => {
      requireGatewayAdmin({ session: ctx.session, orgId: input.orgId });
      return new GatewayModelAccessPolicyService(
        ctx.prisma,
      ).resolveOrgEffective(input.orgId);
    }),

  getPricedModels: protectedOrganizationProcedure
    .input(
      gatewayPolicyOrgInput.extend({
        models: z
          .array(z.string().min(1).max(500))
          .max(GATEWAY_MODEL_PRICES_BATCH_LIMIT),
      }),
    )
    .query(async ({ input, ctx }) => {
      requireGatewayRead({ session: ctx.session, orgId: input.orgId });
      const prices = await findOrganizationModelPrices({
        prismaClient: ctx.prisma,
        organizationId: input.orgId,
        models: input.models,
      });
      return Object.keys(prices);
    }),

  create: protectedOrganizationProcedure
    .input(
      gatewayPolicyOrgInput.extend({
        name: gatewayPolicyNameSchema,
        allowedModels: GatewayModelPatternsRequiredIncludeSchema,
        onlyPricedModels: z.boolean().default(false),
        allowFastMode: z.boolean().default(true),
        maxReasoningLevel: GatewayReasoningLevelSchema.nullable().default(null),
        assignments: gatewayAccessPolicyAssignmentsInputSchema,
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
        onlyPricedModels: input.onlyPricedModels,
        allowFastMode: input.allowFastMode,
        maxReasoningLevel: input.maxReasoningLevel,
        assignments: input.assignments,
        session: ctx.session,
      });
    }),

  update: protectedOrganizationProcedure
    .input(
      gatewayPolicyIdInput.extend({
        name: gatewayPolicyNameSchema,
        allowedModels: GatewayModelPatternsRequiredIncludeSchema,
        onlyPricedModels: z.boolean().default(false),
        allowFastMode: z.boolean().optional(),
        maxReasoningLevel: GatewayReasoningLevelSchema.nullable().optional(),
        expectedUpdatedAt: z.date().optional(),
        assignments: gatewayAccessPolicyAssignmentsInputSchema,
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
        onlyPricedModels: input.onlyPricedModels,
        allowFastMode: input.allowFastMode,
        maxReasoningLevel: input.maxReasoningLevel,
        expectedUpdatedAt: input.expectedUpdatedAt,
        assignments: input.assignments,
        session: ctx.session,
      });
    }),
});
