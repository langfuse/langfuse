import type { PrismaClient } from "@langfuse/shared/src/db";
import { z } from "zod/v4";

import {
  GATEWAY_ACCESS_POLICY_MAX_BULK_DELETE,
  GATEWAY_ACCESS_POLICY_MAX_NAME_LENGTH,
} from "@/src/features/ai-gateway/constants/gatewayAccessPolicies";
import { GATEWAY_TARGET_MAX_ASSIGNMENTS } from "@/src/features/ai-gateway/constants/gatewayTargetConstants";
import { requireGroupsEntitlementIfAssigned } from "@/src/features/ai-gateway/server/gatewayTargetAssignments";
import {
  createGatewayPolicyBulkTargetInput,
  type GatewayPolicyBulkTarget,
} from "@/src/features/ai-gateway/server/policies/gatewayPolicyService";
import {
  createGatewayTargetAssignmentsInputSchema,
  type GatewayTargetAssignmentInput,
} from "@/src/features/ai-gateway/types/gatewayTargetAssignment";
import { hasOrganizationAccess } from "@/src/features/rbac/utils/checkOrganizationAccess";
import {
  type OrgAuthedContext,
  protectedOrganizationProcedure,
} from "@/src/server/api/trpc";

export const gatewayPolicyOrgInput = z.object({ orgId: z.string() });
export const gatewayPolicyIdInput = gatewayPolicyOrgInput.extend({
  id: z.string(),
});
export const gatewayPolicyNameSchema = z
  .string()
  .trim()
  .min(1, "Policies need a name")
  .max(GATEWAY_ACCESS_POLICY_MAX_NAME_LENGTH);

export const gatewayAccessPolicyAssignmentsInputSchema =
  createGatewayTargetAssignmentsInputSchema({
    emptyMessage: "Select who this policy applies to",
    maxTargets: GATEWAY_TARGET_MAX_ASSIGNMENTS,
  });

const offsetPaginatedOrgInput = gatewayPolicyOrgInput.extend({
  page: z.number().int().min(0).default(0),
  limit: z.number().int().min(1).max(100).default(50),
});

const bulkTargetInput = createGatewayPolicyBulkTargetInput(
  GATEWAY_ACCESS_POLICY_MAX_BULK_DELETE,
);

type AccessGate = (params: {
  session: OrgAuthedContext["session"];
  orgId: string;
}) => void;

type PolicyCrudService<TRow> = {
  list: (params: {
    organizationId: string;
    searchQuery?: string;
    page: number;
    limit: number;
    viewer: { canManageGateway: boolean; userId: string };
  }) => Promise<{
    policies: TRow[];
    totalCount: number;
    organizationCount: number;
    defaultPolicyId: string | null;
  }>;
  setAssignmentsForMany: (params: {
    organizationId: string;
    target: GatewayPolicyBulkTarget;
    assignments: GatewayTargetAssignmentInput[];
    session: OrgAuthedContext["session"];
  }) => Promise<{ updatedCount: number }>;
  deleteMany: (params: {
    organizationId: string;
    target: GatewayPolicyBulkTarget;
    session: OrgAuthedContext["session"];
  }) => Promise<{ deletedCount: number }>;
};

/** Shared `list`, `setAssignments`, and `delete` tRPC procedures for gateway access policy routers. */
export function createGatewayPolicyCrudProcedures<TRow>(options: {
  requireListAccess: AccessGate;
  requireWriteAccess: AccessGate;
  getService: (prisma: PrismaClient) => PolicyCrudService<TRow>;
}) {
  return {
    list: protectedOrganizationProcedure
      .input(
        offsetPaginatedOrgInput.extend({
          searchQuery: z.string().trim().optional(),
        }),
      )
      .query(async ({ input, ctx }) => {
        options.requireListAccess({ session: ctx.session, orgId: input.orgId });
        const canManageGateway = hasOrganizationAccess({
          session: ctx.session,
          organizationId: input.orgId,
          scope: "gateway:manage",
        });
        return options.getService(ctx.prisma).list({
          organizationId: input.orgId,
          searchQuery: input.searchQuery || undefined,
          page: input.page,
          limit: input.limit,
          viewer: { canManageGateway, userId: ctx.session.user.id },
        });
      }),

    setAssignments: protectedOrganizationProcedure
      .input(
        gatewayPolicyOrgInput.extend({
          target: bulkTargetInput,
          assignments: gatewayAccessPolicyAssignmentsInputSchema,
        }),
      )
      .mutation(async ({ input, ctx }) => {
        options.requireWriteAccess({
          session: ctx.session,
          orgId: input.orgId,
        });
        requireGroupsEntitlementIfAssigned({
          sessionUser: ctx.session.user,
          orgId: input.orgId,
          assignments: input.assignments,
        });
        return options.getService(ctx.prisma).setAssignmentsForMany({
          organizationId: input.orgId,
          target: input.target,
          assignments: input.assignments,
          session: ctx.session,
        });
      }),

    delete: protectedOrganizationProcedure
      .input(gatewayPolicyOrgInput.extend({ target: bulkTargetInput }))
      .mutation(async ({ input, ctx }) => {
        options.requireWriteAccess({
          session: ctx.session,
          orgId: input.orgId,
        });
        return options.getService(ctx.prisma).deleteMany({
          organizationId: input.orgId,
          target: input.target,
          session: ctx.session,
        });
      }),
  };
}
