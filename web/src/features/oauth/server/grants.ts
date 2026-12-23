import { randomUUID } from "crypto";

import { prisma } from "@langfuse/shared/src/db";

import { invalidateGatewayResolveCacheForApiKey } from "@/src/features/ai-gateway/server/resolve/gatewayResolveCache";
import { auditLog } from "@/src/features/audit-logs/auditLog";

export const GRANT_TTL_SECONDS = 365 * 24 * 60 * 60;

/** ResourceScopes are scopes per API, keyed by the API's resource indicator. */
export type ResourceScopes = Record<string, string[]>;

/** scopesOf lists every API's scopes once. */
export function scopesOf(resourceScopes: ResourceScopes): string[] {
  return [...new Set(Object.values(resourceScopes).flat())];
}

/**
 * createGrant records a connection before the authorization server saves its
 * own copy of it: the provider only knows the user and the client, the grant
 * row also binds the organization membership.
 */
export async function createGrant(params: {
  clientRowId: string;
  orgMembershipId: string;
  resourceScopes: ResourceScopes;
}): Promise<string> {
  const id = randomUUID();
  await prisma.oAuthGrant.create({
    data: {
      id,
      clientId: params.clientRowId,
      orgMembershipId: params.orgMembershipId,
      scopes: scopesOf(params.resourceScopes),
      resources: Object.keys(params.resourceScopes),
      payload: {},
      expiresAt: new Date(Date.now() + GRANT_TTL_SECONDS * 1000),
    },
  });
  return id;
}

/**
 * revokeGrant ends a connection: it is deleted with its tokens, the gateway
 * forgets the access tokens it cached, and it is audited once, by the call
 * that deleted it. The actor defaults to the user who granted it, as when the
 * client revokes it or reuses a token. Returns whether there was a grant to
 * revoke.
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
  const { count } = await prisma.oAuthGrant.deleteMany({
    where: { id: grantId },
  });
  if (count === 0) return false;
  await Promise.all(
    grant.tokens.map(({ id }) => invalidateGatewayResolveCacheForApiKey(id)),
  );
  const { userId, orgId } = grant.organizationMembership;
  await auditLog({
    ...(actor ?? { userId }),
    orgId,
    resourceType: "oauthGrant",
    resourceId: grantId,
    action: "delete",
    before: { clientId: grant.client.clientId, userId, scopes: grant.scopes },
  });
  return true;
}
