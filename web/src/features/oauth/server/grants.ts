import { randomUUID } from "crypto";

import { prisma } from "@langfuse/shared/src/db";

import { invalidateGatewayResolveCacheForApiKey } from "@/src/features/ai-gateway/server/resolve/gatewayResolveCache";
import { auditLog } from "@/src/features/audit-logs/auditLog";

export const GRANT_TTL_SECONDS = 365 * 24 * 60 * 60;

/**
 * createGrant records a connection before the authorization server saves its
 * own copy of it: the provider only knows the user and the client, the grant
 * row also binds the organization membership.
 */
export async function createGrant(params: {
  clientRowId: string;
  orgMembershipId: string;
  resourceScopes: Record<string, string[]>;
}): Promise<string> {
  const id = randomUUID();
  await prisma.oAuthGrant.create({
    data: {
      id,
      clientId: params.clientRowId,
      orgMembershipId: params.orgMembershipId,
      scopes: [...new Set(Object.values(params.resourceScopes).flat())],
      resources: Object.keys(params.resourceScopes),
      payload: {},
      expiresAt: new Date(Date.now() + GRANT_TTL_SECONDS * 1000),
    },
  });
  return id;
}

/**
 * revokeGrant ends a connection: it is audited, then deleted with its tokens,
 * and the gateway forgets the access tokens it cached. The actor defaults to
 * the user who granted it, as when the client revokes it or reuses a token.
 * Returns whether there was a grant to revoke.
 */
export async function revokeGrant(
  grantId: string,
  actor?: { userId: string } | { apiKeyId: string },
): Promise<boolean> {
  const grant = await prisma.oAuthGrant.findUnique({
    where: { id: grantId },
    select: {
      scopes: true,
      client: { select: { clientId: true } },
      organizationMembership: { select: { userId: true, orgId: true } },
      tokens: { where: { type: "ACCESS" }, select: { id: true } },
    },
  });
  if (!grant) return false;
  const { userId, orgId } = grant.organizationMembership;
  await auditLog({
    ...(actor ?? { userId }),
    orgId,
    resourceType: "oauthGrant",
    resourceId: grantId,
    action: "delete",
    before: { clientId: grant.client.clientId, userId, scopes: grant.scopes },
  });
  const { count } = await prisma.oAuthGrant.deleteMany({
    where: { id: grantId },
  });
  await Promise.all(
    grant.tokens.map(({ id }) => invalidateGatewayResolveCacheForApiKey(id)),
  );
  return count > 0;
}
