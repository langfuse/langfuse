import { type IncomingHttpHeaders } from "http";

import {
  type InternalServerError,
  type ServiceUnavailableError,
  type UnauthorizedError,
} from "@langfuse/shared";
import { prisma } from "@langfuse/shared/src/db";
import { OrganizationId, ProjectId } from "@langfuse/shared/rbac";
import { logger } from "@langfuse/shared/src/server";

import { type Authenticated } from "@/src/features/apiKey/authenticator";
import {
  getPoliciesForUser,
  toPrincipalOrganization,
} from "@/src/features/auth/policy/contextResolver";
import { infrastructureError } from "@/src/features/auth/policy/infrastructureError";
import { OrganizationRepository } from "@/src/features/auth/policy/organizationRepository";
import { authorize } from "@/src/features/rbac/authorize";
import {
  unauthorizedError,
  type ErrorResult,
} from "@/src/features/auth/policy/types";

import { isSameResource } from "./authorizationRequest";
import { grantCeilingPolicies } from "./grants";
import { ACCESS_TOKEN_PREFIX, hashSecret } from "./tokens";

/** Grant usage timestamps are refreshed at most this often, to avoid a write per request. */
const LAST_USED_UPDATE_INTERVAL_MS = 5 * 60 * 1000;

const invalidToken = "Invalid or expired OAuth access token";

/** OAuthAuthResult is the resolved context for an OAuth access token, or why it was refused. */
export type OAuthAuthResult =
  | Authenticated
  | ErrorResult<
      UnauthorizedError | InternalServerError | ServiceUnavailableError
    >;

/**
 * authenticateOAuthAccessToken resolves a Bearer access token issued for
 * `resource` into the user's `oauth` principal. Its policies are the user's
 * live roles and the grant's ceiling, so removing the user from the project
 * or revoking the grant takes effect on the next request.
 */
export async function authenticateOAuthAccessToken(
  headers: IncomingHttpHeaders,
  resource: string,
): Promise<OAuthAuthResult> {
  const header = headers.authorization;
  const token = header?.startsWith("Bearer ")
    ? header.slice("Bearer ".length).trim()
    : undefined;
  if (!token?.startsWith(ACCESS_TOKEN_PREFIX)) {
    return unauthorizedError(invalidToken);
  }

  try {
    const accessToken = await prisma.oAuthAccessToken.findUnique({
      where: { tokenHash: hashSecret(token) },
      include: { grant: { include: { client: true } } },
    });
    if (!accessToken || accessToken.expiresAt < new Date()) {
      return unauthorizedError(invalidToken);
    }
    const { grant } = accessToken;
    if (grant.revokedAt || !isSameResource(grant.resource, resource)) {
      return unauthorizedError(invalidToken);
    }

    const found = await new OrganizationRepository().getOrganizationByOrgId(
      grant.orgId,
    );
    if (!found.success) return found;
    if (
      !found.organization ||
      !found.organization.projects.some((p) => p.id === grant.projectId)
    ) {
      return unauthorizedError(invalidToken);
    }

    // Routes that authorize per action (such as MCP tools) still pass
    // authentication, so a user who lost the project must fail here.
    const userPolicies = await getPoliciesForUser(prisma, grant.userId);
    const canReadProject = authorize(
      { policies: [userPolicies] },
      OrganizationId(grant.orgId),
      "project:read",
      ProjectId(grant.projectId),
    ).success;
    if (!canReadProject) return unauthorizedError(invalidToken);
    touchGrant(grant.id, grant.lastUsedAt);

    return {
      success: true,
      context: {
        principal: {
          kind: "oauth",
          userId: grant.userId,
          grantId: grant.id,
          clientId: grant.client.clientId,
          organizations: [toPrincipalOrganization(found.organization)],
          boundResource: { orgId: grant.orgId, projectId: grant.projectId },
        },
        policies: [userPolicies, grantCeilingPolicies(grant)],
      },
    };
  } catch (error) {
    return infrastructureError("failed to resolve OAuth access token", error);
  }
}

function touchGrant(grantId: string, lastUsedAt: Date | null): void {
  if (
    lastUsedAt &&
    Date.now() - lastUsedAt.getTime() < LAST_USED_UPDATE_INTERVAL_MS
  ) {
    return;
  }
  prisma.oAuthGrant
    .update({ where: { id: grantId }, data: { lastUsedAt: new Date() } })
    .catch((error) =>
      logger.warn("Failed to update OAuth grant usage", { grantId, error }),
    );
}
