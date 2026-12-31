import { prisma } from "@langfuse/shared/src/db";
import { ProjectId } from "@langfuse/shared/rbac";

import { type ApiKeyAuthResults } from "@/src/features/apiKeys/server/auth/authenticator";
import { type ContextResolver } from "@/src/features/auth/policy/contextResolver";
import { infrastructureError } from "@/src/features/auth/policy/infrastructureError";
import { unauthorizedError } from "@/src/features/auth/policy/types";

import { apiScopeActions } from "../scopes";
import { hashOAuthCredential, isOAuthServerEnabled } from "./utils";

/** findLiveAccessToken loads an access token issued for `resource` while it and its grant are live, with the grant's user and organization. */
function findLiveAccessToken(token: string, resource: string) {
  const now = new Date();
  return prisma.oAuthToken.findFirst({
    where: {
      id: hashOAuthCredential(token),
      type: "ACCESS",
      resource,
      expiresAt: { gt: now },
      grant: { expiresAt: { gt: now } },
    },
    select: {
      scopes: true,
      grant: {
        select: {
          id: true,
          client: { select: { clientId: true } },
          organizationMembership: { select: { userId: true, orgId: true } },
        },
      },
    },
  });
}

const invalidToken = () =>
  unauthorizedError("Invalid or expired OAuth access token");

/**
 * authenticateOAuthAccessToken resolves an access token issued for `resource`
 * as an ephemeral credential of the grant's user, bound to the grant's
 * organization: an action needs both the user's current roles and the token's
 * scopes on the organization's projects. Nothing is cached, so revocation and
 * role changes apply on the next request; leaving the organization deletes the
 * grant and its tokens.
 */
export async function authenticateOAuthAccessToken(
  token: string,
  resource: string,
  resolver: ContextResolver,
): Promise<ApiKeyAuthResults> {
  if (!isOAuthServerEnabled()) return invalidToken();
  try {
    const row = await findLiveAccessToken(token, resource);
    if (!row) return invalidToken();
    const { grant } = row;
    const { userId, orgId } = grant.organizationMembership;
    return await resolver.resolve({
      authorization: "ephemeral",
      userId,
      actions: apiScopeActions(row.scopes),
      resources: [ProjectId("*")],
      oauthGrant: { grantId: grant.id, clientId: grant.client.clientId, orgId },
    });
  } catch (error) {
    return infrastructureError("failed to verify OAuth access token", error);
  }
}
