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
import { z } from "zod";
import { type NextApiRequest, type NextApiResponse } from "next";
import { assertValidOrgOwnershipChange } from "@/src/features/rbac/server/ownershipChange";
import { requireGatewayEnabledForRole } from "@/src/features/ai-gateway/server/availability";
import { getSfdcService } from "@/src/ee/features/sfdc-sync/server/sfdcService";
import { type AuthorizationContext } from "@/src/features/auth/policy/types";
import { shadowAuth } from "@/src/features/public-api/server/shadowAuth";
import { writeScimError } from "@/src/features/public-api/server/writeError";

const ScimRole = z.enum([
  "OWNER",
  "ADMIN",
  "MEMBER",
  "VIEWER",
  "NONE",
  "AI_GATEWAY",
]);

// First role of `roles`: ["ADMIN"] (Okta) or [{ value: "ADMIN" }] (Entra).
// Undefined means "no explicit role requested".
function parseScimRole(roles: unknown): Role | undefined {
  const first = [roles].flat()[0] as { value?: unknown } | undefined;
  return ScimRole.safeParse(first?.value ?? first).data;
}

// PatchOp operations (RFC 7644 3.5.2), reduced to the attributes Langfuse
// stores: `active` and `roles`. Other attributes are accepted and ignored.
function parsePatchOperations(operations: Record<string, unknown>[]) {
  const patch: { active?: boolean; role?: Role } = {};
  for (const { op, path, value } of operations) {
    const verb = String(op).toLowerCase();
    if (!["add", "replace", "remove"].includes(verb)) {
      throw new InvalidRequestError(`Unsupported PATCH op: ${String(op)}`);
    }
    if (verb === "remove") continue;

    // Entra: { path: "active", value: "False" }, Okta: { value: { active: false } }
    const attrs = path ? { [attributeName(String(path))]: value } : value;
    if (!attrs || typeof attrs !== "object") {
      throw new InvalidRequestError(
        "A PATCH op without path needs an object value",
      );
    }
    for (const [name, attr] of Object.entries(attrs)) {
      if (name.toLowerCase() === "active") patch.active = parseBoolean(attr);
      if (name.toLowerCase() === "roles") patch.role = parseScimRole(attr);
    }
  }
  return patch;
}

// "urn:...:core:2.0:User:active" -> "active", 'roles[primary eq "True"].value' -> "roles"
function attributeName(path: string) {
  return path
    .replace(/^urn:ietf:params:scim:schemas:core:2\.0:User:/i, "")
    .split(/[.[]/)[0];
}

// Entra sends "True"/"False" unless the aadOptscim062020 flag is set
function parseBoolean(value: unknown) {
  const flag = String(value).toLowerCase();
  if (flag !== "true" && flag !== "false") {
    throw new InvalidRequestError("'active' must be a boolean");
  }
  return flag === "true";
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

  // First, check if the user exists in the system at all
  const user = await prisma.user.findUnique({
    where: {
      id: req.query.id as string,
    },
  });

  if (!user) {
    return res.status(404).json({
      schemas: ["urn:ietf:params:scim:api:messages:2.0:Error"],
      detail: "User not found",
      status: 404,
    });
  }

  // Route to the appropriate handler based on HTTP method
  try {
    switch (req.method) {
      case "PATCH":
        return await handlePatch(
          req,
          res,
          user,
          authCheck.scope.orgId,
          authCheck.scope.apiKeyId,
          authCheck.ctx,
        );
      case "PUT":
        return await handlePut(
          req,
          res,
          user,
          authCheck.scope.orgId,
          authCheck.scope.apiKeyId,
          authCheck.ctx,
        );
      case "GET":
        return handleGet(req, res, user, authCheck.scope.orgId);
      case "DELETE":
        return await handleDelete(
          req,
          res,
          user,
          authCheck.scope.orgId,
          authCheck.scope.apiKeyId,
          authCheck.ctx,
        );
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
async function requireOrgMembership(
  res: NextApiResponse,
  orgId: string,
  userId: string,
) {
  const orgMembership = await prisma.organizationMembership.findFirst({
    where: { orgId, userId },
  });
  if (!orgMembership) {
    res.status(404).json({
      schemas: ["urn:ietf:params:scim:api:messages:2.0:Error"],
      detail: "User not found in organization",
      status: 404,
    });
    return null;
  }
  return orgMembership;
}

// GET - Retrieve a specific user
async function handleGet(
  req: NextApiRequest,
  res: NextApiResponse,
  user: User,
  orgId: string,
) {
  // For GET operations, verify the user is a member of the organization.
  if (!(await requireOrgMembership(res, orgId, user.id))) {
    return;
  }

  // Transform to SCIM format
  // With NextJS 15, we can't return NextApiResponse objects anymore
  res.status(200).json({
    schemas: ["urn:ietf:params:scim:schemas:core:2.0:User"],
    id: user.id,
    userName: user.email,
    name: {
      formatted: user.name,
    },
    emails: [
      {
        primary: true,
        value: user.email,
        type: "work",
      },
    ],
    meta: {
      resourceType: "User",
      created: user.createdAt?.toISOString(),
      lastModified: user.updatedAt?.toISOString(),
    },
  });
}

// PATCH - Provision, deprovision, or change the organization role
async function handlePatch(
  req: NextApiRequest,
  res: NextApiResponse,
  user: User,
  orgId: string,
  apiKeyId: string,
  ctx: AuthorizationContext | undefined,
) {
  let body = req.body;

  // Check if body is a string and parse it
  if (typeof body === "string") {
    try {
      body = JSON.parse(body);
    } catch (error) {
      logger.warn("[SCIM] Failed to parse JSON body", error);
      return res.status(400).json({
        schemas: ["urn:ietf:params:scim:api:messages:2.0:Error"],
        detail: "Invalid JSON body",
        status: 400,
      });
    }
  }

  // Validate the request body
  if (
    !body.schemas ||
    !Array.isArray(body.schemas) ||
    !body.schemas.includes("urn:ietf:params:scim:api:messages:2.0:PatchOp")
  ) {
    logger.warn(
      "[SCIM] Invalid request body. Must include 'schemas' with 'urn:ietf:params:scim:api:messages:2.0:PatchOp'.",
      body,
    );
    return res.status(400).json({
      schemas: ["urn:ietf:params:scim:api:messages:2.0:Error"],
      detail:
        "Invalid request body. Must include 'schemas' with 'urn:ietf:params:scim:api:messages:2.0:PatchOp'.",
      status: 400,
    });
  }

  // Check for operations
  if (!body.Operations || !Array.isArray(body.Operations)) {
    logger.warn(
      "[SCIM] Invalid request body. Must include 'Operations' array with at least one operation.",
      body,
    );
    return res.status(400).json({
      schemas: ["urn:ietf:params:scim:api:messages:2.0:Error"],
      detail:
        "Invalid request body. Must include 'Operations' array with at least one operation.",
      status: 400,
    });
  }

  const { active, role } = parsePatchOperations(body.Operations);

  // Only provisioning may target a user outside the organization
  if (active !== true && !(await requireOrgMembership(res, orgId, user.id))) {
    return;
  }

  if (active === false) {
    await deprovisionOrReject(user.id, orgId, apiKeyId, user.email, ctx);
    logger.info(
      `[SCIM] Deprovisioned user ${user.id} from org ${orgId} via PATCH`,
    );
    res.status(204).end();
    return;
  }

  if (active || role) {
    // Without a role, an existing membership keeps its role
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

  await handleGet(req, res, user, orgId);
}

// PUT - Update user details
async function handlePut(
  req: NextApiRequest,
  res: NextApiResponse,
  user: User,
  orgId: string,
  apiKeyId: string,
  ctx: AuthorizationContext | undefined,
) {
  let body = req.body;

  // Check if body is a string and parse it
  if (typeof body === "string") {
    try {
      body = JSON.parse(body);
    } catch (error) {
      logger.warn("[SCIM] Failed to parse JSON body", error);
      return res.status(400).json({
        schemas: ["urn:ietf:params:scim:api:messages:2.0:Error"],
        detail: "Invalid JSON body",
        status: 400,
      });
    }
  }

  // Validate that it's a SCIM user object
  if (
    !body.schemas ||
    !Array.isArray(body.schemas) ||
    !body.schemas.includes("urn:ietf:params:scim:schemas:core:2.0:User")
  ) {
    logger.warn(
      "[SCIM] Invalid request body. Must include 'schemas' with 'urn:ietf:params:scim:schemas:core:2.0:User'.",
      body,
    );
    return res.status(400).json({
      schemas: ["urn:ietf:params:scim:api:messages:2.0:Error"],
      detail:
        "Invalid request body. Must include 'schemas' with 'urn:ietf:params:scim:schemas:core:2.0:User'.",
      status: 400,
    });
  }

  // A caller may only observe or mutate a user already tied to their
  // organization. The sole exception is provisioning (active:true), which
  // legitimately references a global user id in order to add the user.
  const isProvisioning = body.active === true;
  if (!isProvisioning && !(await requireOrgMembership(res, orgId, user.id))) {
    return;
  }

  // Handle active status for provisioning/deprovisioning.
  //
  // `active: true` ensures the user is provisioned. An explicit `roles` value is
  // honoured (the membership is created or updated to that role). When `roles`
  // is omitted we create a default NONE membership if one is missing but leave
  // an existing membership untouched — so a periodic IdP full-sync that omits
  // roles cannot reset an existing member's role back to NONE.
  //
  // Okta profile pushes send `roles` without `active`. The membership check
  // above guarantees the user is already a member, so a roles-only PUT is
  // handled like `active: true`.
  const isRolesOnlyUpdate =
    body.active === undefined && body.roles !== undefined;
  const effectiveActive = isRolesOnlyUpdate ? true : body.active;
  if (typeof effectiveActive === "boolean") {
    if (effectiveActive) {
      const outcome = await provisionMembership({
        userId: user.id,
        orgId,
        apiKeyId,
        email: user.email,
        role: parseScimRole(body.roles),
        ctx,
      });
      logScimProvision(outcome, user.id, orgId, "PUT");
    } else {
      // Deprovision atomically: check + delete in one Serializable txn.
      await deprovisionOrReject(user.id, orgId, apiKeyId, user.email, ctx);
      logger.info(
        `[SCIM] Deprovisioned user ${user.id} from org ${orgId} via PUT`,
      );
    }
  }

  // For PUT operations, we could also update other user attributes like name
  // if they are provided in the request body. For now, matching the existing
  // feature set which only handles active status changes.

  // Return SCIM formatted user (abbreviated)
  // With NextJS 15, we can't return NextApiResponse objects anymore
  res.status(200).json({
    schemas: ["urn:ietf:params:scim:schemas:core:2.0:User"],
    id: user.id,
    userName: user.email,
    meta: {
      resourceType: "User",
      created: user.createdAt?.toISOString(),
      lastModified: user.updatedAt?.toISOString(),
    },
  });
}

// DELETE - Remove user from organization
async function handleDelete(
  req: NextApiRequest,
  res: NextApiResponse,
  user: User,
  orgId: string,
  apiKeyId: string,
  ctx: AuthorizationContext | undefined,
) {
  if (!(await requireOrgMembership(res, orgId, user.id))) {
    return;
  }
  // Deprovision atomically: check + delete in one Serializable txn.
  await deprovisionOrReject(user.id, orgId, apiKeyId, user.email, ctx);
  logger.info(`[SCIM] Removed user ${user.id} from org ${orgId} via DELETE`);

  // Return empty response with 204 No Content.
  // With NextJS 15, we can't return NextApiResponse objects anymore
  res.status(204).end();
}
