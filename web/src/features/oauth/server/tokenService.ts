import { z } from "zod";

import { type OAuthGrant, prisma } from "@langfuse/shared/src/db";
import { logger } from "@langfuse/shared/src/server";

import { getPoliciesForUser } from "@/src/features/auth/policy/contextResolver";

import { isSameResource } from "./authorizationRequest";
import {
  ACCESS_TOKEN_TTL_SECONDS,
  REFRESH_TOKEN_REUSE_GRACE_SECONDS,
  REFRESH_TOKEN_TTL_SECONDS,
} from "./config";
import { OAuthError } from "./errors";
import { hasRoleInOrg, revokeGrant } from "./grants";
import {
  ACCESS_TOKEN_PREFIX,
  generateSecret,
  hashSecret,
  REFRESH_TOKEN_PREFIX,
  verifyPkceS256,
} from "./tokens";

/** TokenResponse is the RFC 6749 §5.1 success body. */
export type TokenResponse = {
  access_token: string;
  token_type: "Bearer";
  expires_in: number;
  refresh_token: string;
  scope: string;
};

const param = z.string().min(1).max(2000);

const TokenRequestSchema = z.discriminatedUnion("grant_type", [
  z.object({
    grant_type: z.literal("authorization_code"),
    code: param,
    redirect_uri: param,
    client_id: param,
    code_verifier: param,
    resource: param.optional(),
  }),
  z.object({
    grant_type: z.literal("refresh_token"),
    refresh_token: param,
    client_id: param,
    resource: param.optional(),
  }),
]);

/** handleTokenRequest serves the token endpoint for the authorization code and refresh token grants. */
export async function handleTokenRequest(
  body: unknown,
): Promise<TokenResponse> {
  const grantType =
    body && typeof body === "object" && "grant_type" in body
      ? body.grant_type
      : undefined;
  if (grantType !== "authorization_code" && grantType !== "refresh_token") {
    throw new OAuthError(
      "unsupported_grant_type",
      "Supported grant types: authorization_code, refresh_token",
    );
  }
  const parsed = TokenRequestSchema.safeParse(body);
  if (!parsed.success) {
    const field = parsed.error.issues[0]?.path.join(".");
    throw new OAuthError(
      "invalid_request",
      field ? `Missing or invalid parameter: ${field}` : "Invalid request",
    );
  }
  const request = parsed.data;
  return request.grant_type === "authorization_code"
    ? exchangeAuthorizationCode(request)
    : refreshAccessToken(request);
}

async function exchangeAuthorizationCode(request: {
  code: string;
  redirect_uri: string;
  client_id: string;
  code_verifier: string;
  resource?: string;
}): Promise<TokenResponse> {
  const authorizationCode = await prisma.oAuthAuthorizationCode.findUnique({
    where: { codeHash: hashSecret(request.code) },
    include: { grant: { include: { client: true } } },
  });
  if (
    !authorizationCode ||
    authorizationCode.grant.client.clientId !== request.client_id
  ) {
    throw invalidGrant("Invalid authorization code");
  }
  const { grant } = authorizationCode;

  if (authorizationCode.consumedAt) {
    // A replayed code may have been stolen; end everything issued from it.
    await revokeGrant(prisma, grant.id, "authorization_code_replayed");
    throw invalidGrant("Authorization code was already used");
  }
  if (authorizationCode.expiresAt < new Date()) {
    throw invalidGrant("Authorization code expired");
  }
  if (authorizationCode.redirectUri !== request.redirect_uri) {
    throw invalidGrant("redirect_uri does not match the authorization request");
  }
  if (!verifyPkceS256(request.code_verifier, authorizationCode.codeChallenge)) {
    throw invalidGrant("PKCE verification failed");
  }
  assertResource(grant, request.resource);
  if (grant.revokedAt) throw invalidGrant("Grant was revoked");

  const consumed = await prisma.oAuthAuthorizationCode.updateMany({
    where: { id: authorizationCode.id, consumedAt: null },
    data: { consumedAt: new Date() },
  });
  if (consumed.count === 0) {
    await revokeGrant(prisma, grant.id, "authorization_code_replayed");
    throw invalidGrant("Authorization code was already used");
  }

  return issueTokens(grant);
}

/**
 * refreshAccessToken rotates the refresh token. A token reused within the
 * grace window gets a fresh pair, since clients race refreshes; reuse after it
 * is treated as theft and revokes the grant.
 */
async function refreshAccessToken(request: {
  refresh_token: string;
  client_id: string;
  resource?: string;
}): Promise<TokenResponse> {
  const refreshToken = await prisma.oAuthRefreshToken.findUnique({
    where: { tokenHash: hashSecret(request.refresh_token) },
    include: { grant: { include: { client: true } } },
  });
  if (
    !refreshToken ||
    refreshToken.grant.client.clientId !== request.client_id
  ) {
    throw invalidGrant("Invalid refresh token");
  }
  const { grant } = refreshToken;
  if (grant.revokedAt) throw invalidGrant("Grant was revoked");
  if (refreshToken.expiresAt < new Date()) {
    throw invalidGrant("Refresh token expired");
  }
  assertResource(grant, request.resource);

  let usedAt = refreshToken.usedAt;
  if (!usedAt) {
    const marked = await prisma.oAuthRefreshToken.updateMany({
      where: { id: refreshToken.id, usedAt: null },
      data: { usedAt: new Date() },
    });
    if (marked.count === 0) {
      usedAt =
        (
          await prisma.oAuthRefreshToken.findUnique({
            where: { id: refreshToken.id },
            select: { usedAt: true },
          })
        )?.usedAt ?? new Date();
    }
  }
  if (
    usedAt &&
    Date.now() - usedAt.getTime() > REFRESH_TOKEN_REUSE_GRACE_SECONDS * 1000
  ) {
    await revokeGrant(prisma, grant.id, "refresh_token_reused");
    logger.warn("OAuth refresh token reused after rotation; grant revoked", {
      grantId: grant.id,
    });
    throw invalidGrant("Refresh token was already used");
  }

  if (
    !hasRoleInOrg(await getPoliciesForUser(prisma, grant.userId), grant.orgId)
  ) {
    await revokeGrant(prisma, grant.id, "user_lost_access");
    throw invalidGrant("The user no longer has access to this organization");
  }

  return issueTokens(grant);
}

/**
 * revokeToken implements RFC 7009. Revoking a refresh token revokes its grant;
 * revoking an access token deletes only that token. Unknown tokens succeed.
 */
export async function revokeToken(body: unknown): Promise<void> {
  const parsed = z
    .object({ token: param, client_id: param.optional() })
    .safeParse(body);
  if (!parsed.success) {
    throw new OAuthError("invalid_request", "Missing token");
  }
  const { token, client_id } = parsed.data;
  const tokenHash = hashSecret(token);
  const belongsToClient = (grant: { client: { clientId: string } }) =>
    !client_id || grant.client.clientId === client_id;

  if (token.startsWith(ACCESS_TOKEN_PREFIX)) {
    const accessToken = await prisma.oAuthAccessToken.findUnique({
      where: { tokenHash },
      include: { grant: { include: { client: true } } },
    });
    if (accessToken && belongsToClient(accessToken.grant)) {
      await prisma.oAuthAccessToken.delete({ where: { id: accessToken.id } });
    }
    return;
  }
  if (token.startsWith(REFRESH_TOKEN_PREFIX)) {
    const refreshToken = await prisma.oAuthRefreshToken.findUnique({
      where: { tokenHash },
      include: { grant: { include: { client: true } } },
    });
    if (refreshToken && belongsToClient(refreshToken.grant)) {
      await revokeGrant(prisma, refreshToken.grantId, "revoked_by_client");
    }
  }
}

async function issueTokens(grant: OAuthGrant): Promise<TokenResponse> {
  const accessToken = generateSecret(ACCESS_TOKEN_PREFIX);
  const refreshToken = generateSecret(REFRESH_TOKEN_PREFIX);
  const now = Date.now();
  await prisma.$transaction([
    prisma.oAuthAccessToken.create({
      data: {
        grantId: grant.id,
        tokenHash: hashSecret(accessToken),
        expiresAt: new Date(now + ACCESS_TOKEN_TTL_SECONDS * 1000),
      },
    }),
    prisma.oAuthRefreshToken.create({
      data: {
        grantId: grant.id,
        tokenHash: hashSecret(refreshToken),
        expiresAt: new Date(now + REFRESH_TOKEN_TTL_SECONDS * 1000),
      },
    }),
    prisma.oAuthClient.update({
      where: { id: grant.oauthClientId },
      data: { lastUsedAt: new Date(now) },
    }),
  ]);
  return {
    access_token: accessToken,
    token_type: "Bearer",
    expires_in: ACCESS_TOKEN_TTL_SECONDS,
    refresh_token: refreshToken,
    scope: grant.scope,
  };
}

function assertResource(grant: OAuthGrant, resource: string | undefined) {
  if (resource && !isSameResource(resource, grant.resource)) {
    throw new OAuthError(
      "invalid_target",
      "The resource does not match the authorization",
    );
  }
}

function invalidGrant(description: string): OAuthError {
  return new OAuthError("invalid_grant", description);
}
