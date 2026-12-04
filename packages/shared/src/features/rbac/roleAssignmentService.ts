/* eslint-disable @repo/no-length-as-boolean */
import {
  SystemRole,
  type Prisma,
  type RoleAssignment as StoredRoleAssignment,
} from "@prisma/client";

import { InvalidRequestError } from "../../errors/InvalidRequestError";
import { NotImplementedError } from "../../errors/NotImplementedError";
import { getApiKeyRoles } from "../../server/auth/apiKeys";
import { withTransaction } from "../../server/utils/withTransaction";
import { getOrgMembershipRoles } from "../memberships/orgMembershipRepository";
import { getProjectMembershipRoles } from "../memberships/projectMembershipRepository";
import {
  hasApiKeyKind,
  hasGroupKind,
  hasOrganizationKind,
  hasSystemRoleKind,
  hasUserKind,
  principalKind,
  untag,
  type PrincipalId,
  type OwnerId,
  type RoleAssignment,
  type RoleId,
  type TenantId,
} from "./types";

/** getRoleAssignmentsForPrincipal loads a principal's stored assignments, backfilling a principal without any from its legacy rows. */
export async function getRoleAssignmentsForPrincipal(
  prisma: Prisma.TransactionClient,
  principalId: PrincipalId,
): Promise<StoredRoleAssignment[]> {
  const assignments = await findRoleAssignments(prisma, principalId);
  if (assignments.length > 0) return assignments;
  // eslint-disable-next-line @typescript-eslint/no-deprecated -- Compatibility until the next major version.
  await backfillRoleAssignments(prisma, principalId);
  return await findRoleAssignments(prisma, principalId);
}

/** assignRole persists a system-role assignment in the supplied tenant. */
export async function assignRole(
  prisma: Prisma.TransactionClient,
  ra: Omit<RoleAssignment, "id" | "createdAt" | "updatedAt">,
): Promise<StoredRoleAssignment> {
  const roleFields = validateRole(ra.roleId);
  return await withTransaction(prisma, async (tx) => {
    const ownerAndTenantFields = await validateTenancy(
      tx,
      ra.tenantId,
      ra.ownerId,
      ra.principalId,
    );
    return await tx.roleAssignment.create({
      data: {
        ...ownerAndTenantFields,
        ...principalFields(ra.principalId),
        ...roleFields,
        tags: ra.tags,
        expiresAt: ra.expiresAt,
      },
    });
  });
}

/** replaceRolesForPrincipal replaces a principal's roles on an owner that carry the new role's tags. */
export async function replaceRolesForPrincipal(
  prisma: Prisma.TransactionClient,
  ra: Omit<RoleAssignment, "id" | "createdAt" | "updatedAt">,
): Promise<StoredRoleAssignment> {
  return await withTransaction(prisma, async (tx) => {
    await revokeRolesForPrincipal(tx, {
      tenantId: ra.tenantId,
      principalId: ra.principalId,
      ownerId: ra.ownerId,
      tags: ra.tags,
    });
    return await assignRole(tx, ra);
  });
}

/** revokeRolesForPrincipal removes a principal's assignments in a tenant, optionally limited to an owner and to the given tags. */
export async function revokeRolesForPrincipal(
  prisma: Prisma.TransactionClient,
  {
    tenantId,
    principalId,
    ownerId,
    tags,
  }: {
    tenantId: TenantId;
    principalId: PrincipalId;
    ownerId?: OwnerId;
    tags?: string[];
  },
): Promise<void> {
  await prisma.roleAssignment.deleteMany({
    where: {
      orgId: untag(tenantId),
      principalId,
      ownerId,
      tags: byTags(tags),
    },
  });
}

/** revokeUserRoles removes every user's assignments on an owner. */
export async function revokeUserRoles(
  prisma: Prisma.TransactionClient,
  { ownerId }: { ownerId: OwnerId },
): Promise<void> {
  await prisma.roleAssignment.deleteMany({
    where: { ownerId, userId: { not: null } },
  });
}

export async function revokeGroupRoles(
  prisma: Prisma.TransactionClient,
  { ownerId }: { ownerId: OwnerId },
): Promise<void> {
  await prisma.roleAssignment.deleteMany({
    where: { ownerId, groupId: { not: null } },
  });
}

/** transferApiKeyRoles moves an owner's api-key assignments to the tenant that now holds the owner. */
export async function transferApiKeyRoles(
  prisma: Prisma.TransactionClient,
  { ownerId, newTenantId }: { ownerId: OwnerId; newTenantId: TenantId },
): Promise<void> {
  await withTransaction(prisma, async (tx) => {
    await validateTenancy(tx, newTenantId, ownerId);
    await tx.roleAssignment.updateMany({
      where: { ownerId, apiKeyId: { not: null } },
      data: { orgId: untag(newTenantId) },
    });
  });
}

/** findRoleAssignments reads a principal's stored assignments that have not expired. */
async function findRoleAssignments(
  prisma: Prisma.TransactionClient,
  principalId: PrincipalId,
): Promise<StoredRoleAssignment[]> {
  return await prisma.roleAssignment.findMany({
    where: {
      principalId,
      OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }],
    },
  });
}

/**
 * backfillRoleAssignments assigns a principal without assignments the roles its legacy rows imply while holding those rows against concurrent writes.
 * @deprecated RoleAssignment backfill will be removed in the next major version.
 */
async function backfillRoleAssignments(
  prisma: Prisma.TransactionClient,
  principalId: PrincipalId,
): Promise<void> {
  await withTransaction(prisma, async (tx) => {
    // eslint-disable-next-line @typescript-eslint/no-deprecated -- Compatibility until the next major version.
    const impliedRoles = await getImpliedRoles(tx, principalId);
    const assignments = await findRoleAssignments(tx, principalId);
    if (assignments.length > 0) return;
    const data: Prisma.RoleAssignmentCreateManyInput[] = [];
    for (const ra of impliedRoles) {
      data.push({
        ...(await validateTenancy(tx, ra.tenantId, ra.ownerId)),
        ...principalFields(ra.principalId),
        ...validateRole(ra.roleId),
      });
    }
    await tx.roleAssignment.createMany({ data, skipDuplicates: true });
  });
}

/**
 * getImpliedRoles share-locks a principal's api key or memberships and returns the role assignments they imply.
 * @deprecated RoleAssignment backfill will be removed in the next major version.
 */
async function getImpliedRoles(
  tx: Prisma.TransactionClient,
  principalId: PrincipalId,
): Promise<Omit<RoleAssignment, "id" | "createdAt" | "updatedAt">[]> {
  if (hasApiKeyKind(principalId)) {
    // eslint-disable-next-line @typescript-eslint/no-deprecated -- Compatibility until the next major version.
    return await getApiKeyRoles(tx, { apiKeyId: untag(principalId) });
  }
  if (!hasUserKind(principalId)) return [];
  const userId = untag(principalId);
  return [
    // eslint-disable-next-line @typescript-eslint/no-deprecated -- Compatibility until the next major version.
    ...(await getOrgMembershipRoles(tx, { userId })),
    // eslint-disable-next-line @typescript-eslint/no-deprecated -- Compatibility until the next major version.
    ...(await getProjectMembershipRoles(tx, { userId })),
  ];
}

/** validateTenancy rejects a group principal outside the tenant and holds project ownership stable until the transaction ends. */
async function validateTenancy(
  tx: Prisma.TransactionClient,
  tenantId: TenantId,
  ownerId: OwnerId,
  principalId?: PrincipalId,
) {
  const orgId = untag(tenantId);
  if (principalId && hasGroupKind(principalId)) {
    const group = await tx.group.findFirst({
      where: { id: untag(principalId), orgId },
      select: { id: true },
    });
    if (!group) {
      throw new InvalidRequestError(
        "Role assignment group must belong to its tenant",
      );
    }
  }
  if (hasOrganizationKind(ownerId)) {
    if (ownerId !== tenantId) {
      throw new InvalidRequestError(
        "Role assignment owner must belong to its tenant",
      );
    }
    return { orgId, ownerId, projectId: null };
  }
  const projectId = untag(ownerId);
  const projects = await tx.$queryRaw<{ id: string }[]>`
    SELECT id FROM projects
    WHERE id = ${projectId} AND org_id = ${orgId}
    FOR SHARE
  `;
  if (projects.length === 0) {
    throw new InvalidRequestError(
      "Role assignment owner must belong to its tenant",
    );
  }
  return { orgId, ownerId, projectId };
}

/** principalFields pairs a tagged principal with its foreign key. */
function principalFields(principalId: PrincipalId) {
  const kind = principalKind(principalId);
  switch (kind) {
    case "user":
      return { principalId, userId: untag(principalId) };
    case "apiKey":
      return { principalId, apiKeyId: untag(principalId) };
    case "group":
      return { principalId, groupId: untag(principalId) };
    default: {
      const exhaustiveCheck: never = kind;
      throw new Error(`Unknown principal kind: ${exhaustiveCheck}`);
    }
  }
}

/** validateRole rejects unsupported roles and returns their storage fields. */
function validateRole(roleId: RoleId) {
  if (!hasSystemRoleKind(roleId)) {
    throw new NotImplementedError("custom roles not yet supported");
  }
  const systemRole = Object.values(SystemRole).find(
    (role) => role === untag(roleId),
  );
  if (systemRole === undefined) {
    throw new InvalidRequestError("Unknown system role");
  }
  return { roleId, systemRole };
}

/** byTags matches assignments carrying every tag, or every assignment when no tags are given. */
function byTags(tags: string[] | undefined) {
  if (!tags?.length) return undefined;
  return { hasEvery: tags };
}
