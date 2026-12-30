import { type NextApiRequest, type NextApiResponse } from "next";
import { z } from "zod";

import { getSfdcService } from "@/src/ee/features/sfdc-sync/server/sfdcService";
import { evictUserAccessCaches } from "@/src/features/rbac/server/evictUserAccessCaches";
import { requireGatewayEnabledForRole } from "@/src/features/ai-gateway/server/availability";
import { auditLog } from "@/src/features/audit-logs/auditLog";
import { deleteSessionViewsWithoutProjectAccess } from "@/src/features/sessions/server/fns/deleteSessionViewsWithoutProjectAccess";
import {
  deleteOrgMembership,
  saveOrgMembership,
} from "@langfuse/shared/memberships";
import { type AuthorizationContext } from "@/src/features/auth/policy/types";
import { authorize } from "@/src/features/rbac/authorize";
import { assertValidOrgOwnershipChange } from "@/src/features/rbac/server/ownershipChange";
import { Role } from "@langfuse/shared";
import { OrganizationId } from "@langfuse/shared/rbac";
import { prisma } from "@langfuse/shared/src/db";
import { withTransaction } from "@/src/features/context/withTransaction";
import { deleteApiKeys } from "@/src/features/apiKeys/server/fns/deleteApiKeys";
import { withPrisma } from "@/src/features/context/withPrisma";
import { recordEndingConnections } from "@/src/features/oauth/server/storage";
import { userEmailQuerySchema } from "@/src/ee/features/admin-api/server/userEmailQuery";

// Schema for request body validation
const MembershipSchema = z.object({
  userId: z.string(),
  role: z.enum(Role),
});

// Schema for delete request body validation
const DeleteMembershipSchema = z.object({
  userId: z.string(),
});

/**
 * handleGetMemberships lists the memberships of an organization, optionally
 * filtered to the user matching the `email` query param.
 */
export async function handleGetMemberships(
  req: NextApiRequest,
  res: NextApiResponse,
  orgId: string,
) {
  const query = userEmailQuerySchema.safeParse(req.query);
  if (!query.success) {
    return res.status(400).json({ error: "Invalid email" });
  }
  const { email } = query.data;

  const memberships = await prisma.organizationMembership.findMany({
    where: { orgId, ...(email && { user: { email } }) },
    include: {
      user: {
        select: {
          id: true,
          email: true,
          name: true,
        },
      },
    },
  });

  return res.status(200).json({
    memberships: memberships.map((membership) => ({
      userId: membership.userId,
      role: membership.role,
      email: membership.user.email,
      name: membership.user.name,
    })),
  });
}

/** handleUpdateMembership upserts and audits an authorized organization membership. */
export async function handleUpdateMembership(
  req: NextApiRequest,
  res: NextApiResponse,
  orgId: string,
  apiKeyId: string,
  context: AuthorizationContext,
) {
  const validatedBody = MembershipSchema.safeParse(req.body);
  if (!validatedBody.success) {
    return res.status(400).json({
      error: "Invalid request body",
      details: validatedBody.error.issues,
    });
  }

  // Check if user exists
  const user = await prisma.user.findUnique({
    where: {
      id: validatedBody.data.userId,
    },
  });

  if (!user) {
    return res.status(404).json({
      error: "User not found",
    });
  }

  const membership = await prisma.$transaction(async (tx) => {
    const before = await tx.organizationMembership.findUnique({
      where: { orgId_userId: { orgId, userId: validatedBody.data.userId } },
    });
    assertAuthorizeMembershipChange(context, orgId);
    await assertValidOrgOwnershipChange({
      tx,
      context,
      orgId,
      from: before?.role,
      to: validatedBody.data.role,
    });
    if (before?.role !== validatedBody.data.role) {
      requireGatewayEnabledForRole(orgId, validatedBody.data.role);
    }
    const after = await saveOrgMembership(tx, {
      orgId,
      userId: validatedBody.data.userId,
      role: validatedBody.data.role,
    });
    await auditLog(
      {
        orgId,
        apiKeyId,
        resourceType: "orgMembership",
        resourceId: after.id,
        action: before ? "update" : "create",
        before: before ?? undefined,
        after,
      },
      tx,
    );
    await deleteSessionViewsWithoutProjectAccess(tx, {
      userId: validatedBody.data.userId,
      orgId,
    });
    return after;
  });
  await evictUserAccessCaches(prisma, {
    orgId,
    userIds: [membership.userId],
  });

  await getSfdcService()?.setUserRole({
    orgId,
    userId: membership.userId,
    email: user.email,
    role: membership.role,
  });

  return res.status(200).json({
    userId: membership.userId,
    role: membership.role,
    email: user.email,
    name: user.name,
  });
}

/** handleDeleteMembership removes and audits an authorized organization membership. */
export async function handleDeleteMembership(
  req: NextApiRequest,
  res: NextApiResponse,
  orgId: string,
  apiKeyId: string,
  context: AuthorizationContext,
) {
  const validatedBody = DeleteMembershipSchema.safeParse(req.body);
  if (!validatedBody.success) {
    return res.status(400).json({
      error: "Invalid request body",
      details: validatedBody.error.issues,
    });
  }

  const callerCtx = withPrisma(context);
  const deleted = await withTransaction(callerCtx, async (txCtx, tx) => {
    const before = await tx.organizationMembership.findUnique({
      where: { orgId_userId: { orgId, userId: validatedBody.data.userId } },
    });
    assertAuthorizeMembershipChange(context, orgId);
    if (!before) return false;
    await assertValidOrgOwnershipChange({
      tx,
      context,
      orgId,
      from: before.role,
    });
    await recordEndingConnections(
      tx,
      { userId: before.userId, orgId },
      { apiKeyId },
      "membership_removed",
    );
    await deleteOrgMembership(tx, { orgId, userId: before.userId });
    await auditLog(
      {
        orgId,
        apiKeyId,
        resourceType: "orgMembership",
        resourceId: before.id,
        action: "delete",
        before,
      },
      tx,
    );
    await deleteApiKeys({
      ctx: txCtx,
      input: {
        userId: before.userId,
        orgId,
      },
    });
    await deleteSessionViewsWithoutProjectAccess(tx, {
      userId: validatedBody.data.userId,
      orgId,
    });
    return true;
  });

  if (deleted) {
    const user = await prisma.user.findUnique({
      where: { id: validatedBody.data.userId },
      select: { email: true },
    });
    await getSfdcService()?.removeUser({
      orgId,
      userId: validatedBody.data.userId,
      email: user?.email,
    });
  }

  return res.status(200).json({
    message: "Membership deleted successfully",
    userId: validatedBody.data.userId,
  });
}

function assertAuthorizeMembershipChange(
  context: AuthorizationContext,
  orgId: string,
) {
  const organization = OrganizationId(orgId);
  const membershipAccess = authorize(
    context,
    organization,
    "organizationMembers:CUD",
    organization,
  );
  if (!membershipAccess.success) throw membershipAccess.error;
}
