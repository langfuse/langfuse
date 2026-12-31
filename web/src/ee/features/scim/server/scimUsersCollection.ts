import { prisma } from "@langfuse/shared/src/db";
import { logger } from "@langfuse/shared/src/server";
import { env } from "@/src/env.mjs";
import { type NextApiRequest, type NextApiResponse } from "next";
import { isBaseError } from "@langfuse/shared";
import { auditLog } from "@/src/features/audit-logs/auditLog";
import { createOrgMembership } from "@langfuse/shared/memberships";
import { assertValidOrgOwnershipChange } from "@/src/features/rbac/server/ownershipChange";
import { requireGatewayEnabledForRole } from "@/src/features/ai-gateway/server/availability";
import { getSfdcService } from "@/src/ee/features/sfdc-sync/server/sfdcService";
import { writeScimError } from "@/src/features/public-api/server/writeError";
import { type ScimUsersActor } from "@/src/features/scim/server/scimUsers";
import {
  readScimUser,
  requireCreateRole,
  toScimUser,
} from "@/src/ee/features/scim/server/scimUserPayload";
const SCIM_USERS_MAX_RESULTS = 100;

export function parseScimUsersPagination(query: {
  startIndex?: unknown;
  count?: unknown;
}): { startIndex: number; count: number } {
  const startIndex = Math.max(
    parseInt(String(query.startIndex ?? "1"), 10) || 1,
    1,
  );
  const rawCount = parseInt(String(query.count ?? ""), 10);
  const count = Math.min(
    Math.max(Number.isNaN(rawCount) ? SCIM_USERS_MAX_RESULTS : rawCount, 0),
    SCIM_USERS_MAX_RESULTS,
  );
  return { startIndex, count };
}

export async function handleScimUsersCollection(
  req: NextApiRequest,
  res: NextApiResponse,
  actor: ScimUsersActor,
) {
  logger.info(
    `[SCIM] Received request for /api/public/scim/Users with method ${req.method} for orgId ${actor.orgId}`,
  );

  if (req.method === "GET") {
    try {
      const { filter } = req.query;
      const { startIndex: parsedStartIndex, count: parsedCount } =
        parseScimUsersPagination(req.query);

      let whereClause = {};
      if (filter && typeof filter === "string") {
        // Parse filter for userName eq "value"
        const match = filter.match(/userName eq "([^"]+)"/i);
        if (match && match[1]) {
          whereClause = {
            ...whereClause,
            email: match[1].toLowerCase(),
          };
        }
      }

      // Get total count for pagination
      const totalCount = await prisma.organizationMembership.count({
        where: {
          user: whereClause,
          orgId: actor.orgId,
        },
      });

      // Get users with pagination (RFC 7644 §3.4.2.4: count=0 returns totalResults only)
      const userMapping =
        parsedCount === 0
          ? []
          : await prisma.organizationMembership.findMany({
              where: {
                user: whereClause,
                orgId: actor.orgId,
              },
              skip: parsedStartIndex - 1, // SCIM uses 1-based indexing
              take: parsedCount,
              select: {
                id: true,
                user: true,
              },
            });

      // Transform to SCIM format
      const scimUsers = userMapping.map((userMap) => toScimUser(userMap.user));

      return res.status(200).json({
        schemas: ["urn:ietf:params:scim:api:messages:2.0:ListResponse"],
        totalResults: totalCount,
        startIndex: parsedStartIndex,
        itemsPerPage: scimUsers.length,
        Resources: scimUsers,
      });
    } catch (error) {
      logger.error("[SCIM] Error retrieving users", error);
      return res.status(500).json({
        schemas: ["urn:ietf:params:scim:api:messages:2.0:Error"],
        detail: "Internal server error",
        status: 500,
      });
    }
  }

  if (req.method === "POST") {
    try {
      let body = req.body;
      if (typeof body === "string") {
        try {
          body = JSON.parse(body);
        } catch (error) {
          logger.error("[SCIM] Failed to parse JSON body", error);
          return res.status(400).json({
            schemas: ["urn:ietf:params:scim:api:messages:2.0:Error"],
            detail: "Invalid JSON body",
            status: 400,
          });
        }
      }

      // A `password` in the request body is accepted and ignored. Setting it
      // created a usable login credential for an email address nobody had
      // verified, so an org-scoped key could pre-register an account for
      // someone else's address. Ignoring rather than rejecting is deliberate:
      // RFC 7644 3.3 lets a service provider ignore POSTed content, the
      // attribute is `returned: "never"` so no conformant client can observe
      // the difference, and Okta sends a placeholder password on every create
      // even when password sync is disabled — rejecting it would break those
      // syncs. Users authenticate via SSO, or claim the account through the
      // password-reset flow.
      const resource = readScimUser(body);
      const { userName } = resource;

      if (!userName) {
        logger.warn("[SCIM] userName is required for user creation");
        return res.status(400).json({
          schemas: ["urn:ietf:params:scim:api:messages:2.0:Error"],
          detail: "userName is required",
          status: 400,
        });
      }

      const role = requireCreateRole(resource.roles);

      await assertValidOrgOwnershipChange({
        tx: prisma,
        context: actor.ctx,
        orgId: actor.orgId,
        from: undefined,
        to: role,
      });
      requireGatewayEnabledForRole(actor.orgId, role);

      // Check if user already exists. Normalize the email to lowercase to
      // stay consistent with the upsert below; otherwise a case-variant
      // userName slips past the duplicate check and the upsert can collide
      // with an existing user row.
      const normalizedEmail = userName.toLowerCase();
      const existingUser = await prisma.organizationMembership.findMany({
        where: {
          user: {
            email: normalizedEmail,
          },
          orgId: actor.orgId,
        },
      });

      if (existingUser.length > 0) {
        logger.warn(
          `[SCIM] User ${existingUser[0].userId} already exists in organization ${actor.orgId}`,
        );
        return res.status(409).json({
          schemas: ["urn:ietf:params:scim:api:messages:2.0:Error"],
          detail: "User with this userName already exists",
          status: 409,
        });
      }

      // Create the user
      const user = await prisma.user.upsert({
        where: {
          email: normalizedEmail,
        },
        create: {
          email: normalizedEmail,
          name: resource.name,
          v4BetaEnabled:
            env.LANGFUSE_MIGRATION_V4_WRITE_MODE === "events_only" ||
            (env.LANGFUSE_MIGRATION_V4_WRITE_MODE === "dual" &&
              Boolean(env.NEXT_PUBLIC_LANGFUSE_CLOUD_REGION)),
        },
        update: {},
      });
      const orgMembership = await createOrgMembership(prisma, {
        userId: user.id,
        orgId: actor.orgId,
        role,
      });
      await auditLog({
        resourceType: "orgMembership",
        resourceId: orgMembership.id,
        action: "create",
        after: orgMembership,
        apiKeyId: actor.apiKeyId,
        orgId: actor.orgId,
      });
      logger.info(
        `[SCIM] Assigned user ${user.id} to org ${actor.orgId} with role ${role}`,
      );

      await getSfdcService()?.upsertUser({
        userId: user.id,
        email: user.email,
        name: user.name,
        createdAt: user.createdAt,
        // SCIM provisioning is org-admin-driven, never an organic signup.
        leadSource: "Langfuse Cloud Invite",
      });
      await getSfdcService()?.setUserRole({
        orgId: actor.orgId,
        userId: user.id,
        email: user.email,
        role,
      });

      // Return SCIM formatted user
      return res.status(201).json(toScimUser(user));
    } catch (error) {
      logger.error("[SCIM] Failed to create user", error);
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
}
