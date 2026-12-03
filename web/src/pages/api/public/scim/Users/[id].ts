import { cors, runMiddleware } from "@/src/features/public-api/server/cors";
import { auditLog } from "@/src/features/audit-logs/auditLog";
import { deleteSessionViewsWithoutProjectAccess } from "@/src/features/sessions/server/fns/deleteSessionViewsWithoutProjectAccess";
import {
  createOrgMembership,
  deleteOrgMembership,
  updateOrgMembership,
} from "@langfuse/shared/memberships";
import {
  deleteUserBoundApiKeys,
  evictRevokedApiKeys,
} from "@/src/features/ai-gateway/server/apiKey/userBoundApiKeys";
import { Prisma, prisma, type User, type Role } from "@langfuse/shared/src/db";
import { logger, withSerializableRetry } from "@langfuse/shared/src/server";
import { evictUserAccessCaches } from "@/src/features/rbac/server/evictUserAccessCaches";
import {
  InvalidRequestError,
  isBaseError,
  LangfuseConflictError,
  hasEntitlementBasedOnPlan,
} from "@langfuse/shared";
import { type NextApiRequest, type NextApiResponse } from "next";
import { assertValidOrgOwnershipChange } from "@/src/features/rbac/server/ownershipChange";
import { requireGatewayEnabledForRole } from "@/src/features/ai-gateway/server/availability";
import { getSfdcService } from "@/src/ee/features/sfdc-sync/server/sfdcService";
import { type AuthorizationContext } from "@/src/features/auth/policy/types";
import { shadowAuth } from "@/src/features/public-api/server/shadowAuth";
import { writeScimError } from "@/src/features/public-api/server/writeError";
import {
  readActive,
  readRole,
  readScimUser,
  readUserPatch,
  SCIM_USER_SCHEMA,
  toScimUser,
} from "@/src/features/scim/server/user";

type ScimTarget = {
  user: User;
  orgId: string;
  apiKeyId: string;
  ctx: AuthorizationContext | undefined;
};

// Members of the caller's org only, unless re-provisioning (`active: true`).
async function findTargetUser(
  userId: string,
  orgId: string,
  allowNonMember: boolean,
) {
  return prisma.user.findFirst({
    where: {
      id: userId,
      ...(!allowNonMember && { organizationMemberships: { some: { orgId } } }),
    },
  });
}

function parseJsonBody(body: unknown) {
  if (typeof body !== "string" || !body) return body;
  try {
    return JSON.parse(body);
  } catch {
    throw new InvalidRequestError("Invalid JSON body");
  }
}

type ProvisionOutcome =
  | { kind: "created"; role: Role }
  | { kind: "updated"; role: Role }
  | { kind: "unchanged"; role: Role };

// Provision a user into an organization in response to a SCIM `active: true`.
//
// Behaviour:
// - role provided  → set the membership to that role (create if missing,
//   update if it differs). An explicit role is always honoured.
// - role omitted    → create the membership with the default NONE role when it
//   is missing, but leave an existing membership untouched. This is what keeps
//   a periodic IdP full-sync (which omits roles) from resetting a member's role
//   back to NONE.
//
// Writes an audit log entry and fires the SFDC membership sync only when state
// actually changes (create/update), never for a no-op — so a periodic IdP
// full-sync that re-PUTs every member does not ping SFDC on every cycle.
async function provisionMembership({
  userId,
  orgId,
  apiKeyId,
  email,
  role,
  ctx,
}: {
  userId: string;
  orgId: string;
  apiKeyId: string;
  email: string | null;
  role?: Role;
  ctx: AuthorizationContext | undefined;
}): Promise<ProvisionOutcome> {
  // Apply an explicit role to an existing membership. The membership is
  // re-read INSIDE the Serializable transaction so the no-op check, the
  // last-OWNER guard, and the update all act on the same snapshot — a read
  // taken outside the transaction could race a concurrent promotion or
  // deprovision past the guard (Postgres SSI only protects reads made within
  // the transaction). Returns "missing" when the membership disappeared before
  // the transaction started, so the caller can fall through to the create
  // path.
  const applyRoleToExisting = async (
    targetRole: Role,
  ): Promise<ProvisionOutcome | "missing"> => {
    try {
      const result = await withSerializableRetry(prisma, async (tx) => {
        const current = await tx.organizationMembership.findUnique({
          where: { orgId_userId: { orgId, userId } },
        });
        if (!current) {
          return { t: "missing" as const };
        }
        if (current.role === targetRole) {
          return { t: "unchanged" as const, role: current.role };
        }
        await assertValidOrgOwnershipChange({
          tx,
          context: ctx,
          orgId,
          from: current.role,
          to: targetRole,
        });
        requireGatewayEnabledForRole(orgId, targetRole);
        const updated = await updateOrgMembership(tx, {
          orgId,
          userId,
          role: targetRole,
        });
        await deleteSessionViewsWithoutProjectAccess(tx, { userId, orgId });
        return {
          t: "updated" as const,
          before: current,
          after: updated,
        };
      });

      if (result.t === "missing") {
        return "missing";
      }
      if (result.t === "unchanged") {
        return { kind: "unchanged", role: result.role };
      }

      await evictUserAccessCaches(prisma, { orgId, userIds: [userId] });
      await auditLog({
        resourceType: "orgMembership",
        resourceId: result.after.id,
        action: "update",
        before: result.before,
        after: result.after,
        apiKeyId,
        orgId,
      });
      await getSfdcService()?.setUserRole({
        orgId,
        userId,
        email,
        role: targetRole,
      });
      return { kind: "updated", role: targetRole };
    } catch (error) {
      // Serialization failure (P2034) that outlasted the retries; surface as
      // 409 so the SCIM client retries.
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === "P2034"
      ) {
        throw new LangfuseConflictError(
          "Concurrent update conflict for this user. Please retry.",
        );
      }
      throw error;
    }
  };

  const existing = await prisma.organizationMembership.findUnique({
    where: { orgId_userId: { orgId, userId } },
  });
  if (existing) {
    // No explicit role requested → leave the membership untouched.
    if (role === undefined) {
      return { kind: "unchanged", role: existing.role };
    }
    const applied = await applyRoleToExisting(role);
    if (applied !== "missing") {
      return applied;
    }
    // Membership vanished between the read and the transaction (concurrent
    // deprovision) — fall through to the create path below.
  }

  // Missing → create with the explicit role when provided, otherwise NONE.
  const roleToCreate: Role = role ?? "NONE";
  await assertValidOrgOwnershipChange({
    tx: prisma,
    context: ctx,
    orgId,
    from: undefined,
    to: roleToCreate,
  });
  requireGatewayEnabledForRole(orgId, roleToCreate);
  try {
    const created = await createOrgMembership(prisma, {
      userId,
      orgId,
      role: roleToCreate,
    });
    await auditLog({
      resourceType: "orgMembership",
      resourceId: created.id,
      action: "create",
      after: created,
      apiKeyId,
      orgId,
    });
    await getSfdcService()?.setUserRole({
      orgId,
      userId,
      email,
      role: roleToCreate,
    });
    return { kind: "created", role: roleToCreate };
  } catch (error) {
    // A concurrent provisioning request created the row first. Apply the
    // requested role onto it (if any), keeping the periodic sync idempotent.
    if (error instanceof LangfuseConflictError) {
      if (role === undefined) {
        return { kind: "unchanged", role: roleToCreate };
      }
      const applied = await applyRoleToExisting(role);
      // "missing" here means the row vanished again right after the conflict;
      // don't loop — report the request as applied with no changes, like the
      // pre-existing fallback did. The next sync converges.
      return applied === "missing"
        ? { kind: "unchanged", role: roleToCreate }
        : applied;
    }
    throw error;
  }
}

// Single place for the SCIM provisioning log line so PUT and PATCH stay
// consistent.
function logScimProvision(
  outcome: ProvisionOutcome,
  userId: string,
  orgId: string,
  via: "PUT" | "PATCH",
) {
  switch (outcome.kind) {
    case "created":
      logger.info(
        `[SCIM] Provisioned user ${userId} in org ${orgId} with role ${outcome.role} via ${via}`,
      );
      break;
    case "updated":
      logger.info(
        `[SCIM] Updated role for user ${userId} in org ${orgId} to ${outcome.role} via ${via}`,
      );
      break;
    case "unchanged":
      logger.info(
        `[SCIM] User ${userId} already a member of org ${orgId}; no changes via ${via}`,
      );
      break;
  }
}

// Mirrors the tRPC `deleteMembership` invariant. Wraps the owner-count check
// and the membership delete in a single Serializable transaction so two
// concurrent SCIM deprovision requests cannot both pass the guard and orphan
// the org.
// Audits and syncs the removal to SFDC only when a membership was
// actually deleted, never for a no-op (already absent).
async function deprovisionOrReject(
  userId: string,
  orgId: string,
  apiKeyId: string,
  email: string | null,
  ctx: AuthorizationContext | undefined,
): Promise<void> {
  try {
    const outcome = await withSerializableRetry(prisma, async (tx) => {
      const membership = await tx.organizationMembership.findUnique({
        where: { orgId_userId: { orgId, userId } },
        // Capture the project memberships that Postgres cascade-deletes with
        // this row (ProjectMembership.organizationMembership is onDelete:
        // Cascade) so the audit `before` preserves which projects the user
        // could access. They are unrecoverable once the delete commits, and
        // this keeps parity with the tRPC deleteMembership audit entry.
        include: { ProjectMemberships: true },
      });
      // Already absent: nothing to delete. Idempotent success, no audit.
      if (!membership) {
        return { result: "noop" as const };
      }
      await assertValidOrgOwnershipChange({
        tx,
        context: ctx,
        orgId,
        from: membership.role,
      });
      await deleteOrgMembership(tx, { orgId, userId });
      const revokedKeys = await deleteUserBoundApiKeys(tx, { userId, orgId });
      await deleteSessionViewsWithoutProjectAccess(tx, { userId, orgId });
      return { result: "deleted" as const, membership, revokedKeys };
    });

    // Only audit and sync when a membership was actually removed.
    if (outcome.result === "deleted") {
      await evictRevokedApiKeys(outcome.revokedKeys, { apiKeyId });
      await auditLog({
        resourceType: "orgMembership",
        resourceId: outcome.membership.id,
        action: "delete",
        before: outcome.membership,
        apiKeyId,
        orgId,
      });
      await getSfdcService()?.removeUser({ orgId, userId, email });
    }
  } catch (error) {
    // Postgres maps a serialization failure to Prisma error code P2034 ("could
    // not serialize access due to concurrent update"). Once retries run out,
    // surface as 409 so the SCIM client retries; on retry the guard will see
    // the updated owner count.
    if (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === "P2034"
    ) {
      throw new LangfuseConflictError(
        "Concurrent deprovision conflict for this user. Please retry.",
      );
    }
    throw error;
  }
}

export default async function handler(
  req: NextApiRequest,
  res: NextApiResponse,
) {
  await runMiddleware(req, res, cors);

  if (!["GET", "DELETE", "PATCH", "PUT"].includes(req.method || "")) {
    logger.error(
      `[SCIM] Method not allowed for ${req.method} on /api/public/scim/Users/[id]`,
    );
    return res.status(405).json({
      schemas: ["urn:ietf:params:scim:api:messages:2.0:Error"],
      detail: "Method not allowed",
      status: 405,
    });
  }

  // CHECK AUTH
  const authCheck = await shadowAuth({
    req,
    action:
      req.method === "GET"
        ? "organizationMembers:read"
        : "organizationMembers:CUD",
    allowedAccessLevels: ["organization"],
  });
  if (!authCheck.success) {
    return writeScimError(res, authCheck.error);
  }
  // END CHECK AUTH

  // Gate SCIM provisioning behind the `admin-api` entitlement, matching the
  // sibling organization admin endpoints (memberships, projects, apiKeys).
  // Without this, any org-scoped key could mutate memberships and roles on
  // plans that do not include the feature.
  if (
    !hasEntitlementBasedOnPlan({
      plan: authCheck.scope.plan,
      entitlement: "admin-api",
    })
  ) {
    return res.status(403).json({
      schemas: ["urn:ietf:params:scim:api:messages:2.0:Error"],
      detail: "This feature is not available on your current plan.",
      status: 403,
    });
  }

  logger.info(
    `[SCIM] Received request for /api/public/scim/Users/[id] with method ${req.method} for orgId ${authCheck.scope.orgId} and userId ${req.query.id}`,
  );

  try {
    const body = parseJsonBody(req.body);
    const patch = req.method === "PATCH" ? readUserPatch(body) : undefined;
    const resource = req.method === "PUT" ? readScimUser(body) : undefined;
    if (resource && !resource.schemas.includes(SCIM_USER_SCHEMA)) {
      throw new InvalidRequestError(
        `Invalid request body. Must include 'schemas' with '${SCIM_USER_SCHEMA}'.`,
      );
    }
    const reprovisioning =
      patch?.active === true ||
      (resource !== undefined && readActive(resource.active) === true);
    const user = await findTargetUser(
      req.query.id as string,
      authCheck.scope.orgId,
      reprovisioning,
    );
    if (!user) {
      return res.status(404).json({
        schemas: ["urn:ietf:params:scim:api:messages:2.0:Error"],
        detail: "User not found",
        status: 404,
      });
    }
    const target: ScimTarget = {
      user,
      orgId: authCheck.scope.orgId,
      apiKeyId: authCheck.scope.apiKeyId,
      ctx: authCheck.ctx,
    };

    switch (req.method) {
      case "PATCH":
        return await handlePatch(res, patch!, target);
      case "PUT":
        return await handlePut(res, resource!, target);
      case "GET":
        return res.status(200).json(toScimUser(user));
      case "DELETE":
        return await handleDelete(res, target);
      default:
        // This should never happen due to the check at the beginning
        return res.status(405).json({
          schemas: ["urn:ietf:params:scim:api:messages:2.0:Error"],
          detail: "Method not allowed",
          status: 405,
        });
    }
  } catch (error) {
    logger.error(
      `[SCIM] Error handling user ${req.query.id} for ${req.method}`,
      error,
    );
    if (isBaseError(error)) {
      return writeScimError(res, error);
    }
    return res.status(500).json({
      schemas: ["urn:ietf:params:scim:api:messages:2.0:Error"],
      detail: "Internal server error",
      status: 500,
    });
  }
}

// Resolve the caller organization's membership for `userId`. When the user is
// not a member, write a 404 that never echoes any of the user's attributes and
// return null.
// GET - Retrieve a specific user
async function handlePatch(
  res: NextApiResponse,
  { active, role }: ReturnType<typeof readUserPatch>,
  { user, orgId, apiKeyId, ctx }: ScimTarget,
) {
  if (active === false) {
    await deprovisionOrReject(user.id, orgId, apiKeyId, user.email, ctx);
    logger.info(
      `[SCIM] Deprovisioned user ${user.id} from org ${orgId} via PATCH`,
    );
    res.status(204).end();
    return;
  }

  if (active === true || role !== undefined) {
    const outcome = await provisionMembership({
      userId: user.id,
      orgId,
      apiKeyId,
      email: user.email,
      role,
      ctx,
    });
    logScimProvision(outcome, user.id, orgId, "PATCH");
  }

  res.status(200).json(toScimUser(user));
}

// PUT - Update user details
async function handlePut(
  res: NextApiResponse,
  resource: ReturnType<typeof readScimUser>,
  { user, orgId, apiKeyId, ctx }: ScimTarget,
) {
  const active = readActive(resource.active);

  // `active: true` ensures the user is provisioned. An explicit `roles` value is
  // honoured (the membership is created or updated to that role). When `roles`
  // is omitted we create a default NONE membership if one is missing but leave
  // an existing membership untouched — so a periodic IdP full-sync that omits
  // roles cannot reset an existing member's role back to NONE.
  //
  // Okta profile pushes send `roles` without `active`.
  const rolesOnly = !resource.activeProvided && resource.rolesProvided;
  const effectiveActive = rolesOnly ? true : active;
  if (effectiveActive === true) {
    const outcome = await provisionMembership({
      userId: user.id,
      orgId,
      apiKeyId,
      email: user.email,
      role: readRole(resource.roles),
      ctx,
    });
    logScimProvision(outcome, user.id, orgId, "PUT");
  } else if (effectiveActive === false) {
    await deprovisionOrReject(user.id, orgId, apiKeyId, user.email, ctx);
    logger.info(
      `[SCIM] Deprovisioned user ${user.id} from org ${orgId} via PUT`,
    );
  }
  // With NextJS 15, we can't return NextApiResponse objects anymore
  res.status(200).json(toScimUser(user, effectiveActive !== false));
}

// DELETE - Remove user from organization
async function handleDelete(
  res: NextApiResponse,
  { user, orgId, apiKeyId, ctx }: ScimTarget,
) {
  await deprovisionOrReject(user.id, orgId, apiKeyId, user.email, ctx);
  logger.info(`[SCIM] Removed user ${user.id} from org ${orgId} via DELETE`);
  res.status(204).end();
}
