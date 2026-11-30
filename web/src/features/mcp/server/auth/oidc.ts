/**
 * OIDC bearer-token authentication for the MCP endpoint.
 *
 * Validates `Authorization: Bearer <JWT>` against a configured OIDC issuer
 * using its JWKS, then resolves the JWT principal to a Langfuse user and
 * requires a project membership for the project identified by the
 * `X-Langfuse-Project-Id` request header.
 *
 * Project selection is header-based, not claim-based, so the same JWT can
 * be reused across projects the user is a member of without re-issuing tokens.
 *
 * Synthetic `apiKeyId` / `publicKey` strings of the form `oidc:<userId>` and
 * `oidc` are populated on the resulting ServerContext so audit logs and
 * downstream public-API helpers keep working unchanged; the real per-user
 * identity is on `userId` and `authMethod === "oidc"`.
 */

import { createRemoteJWKSet, jwtVerify, type JWTPayload } from "jose";
import { type NextApiRequest } from "next";
import { prisma } from "@langfuse/shared/src/db";
import {
  ForbiddenError,
  InternalServerError,
  UnauthorizedError,
} from "@langfuse/shared";
import { env } from "@/src/env.mjs";
import { logger } from "@langfuse/shared/src/server";
import { type ServerContext } from "@/src/features/mcp/types";

const PROJECT_ID_HEADER = "x-langfuse-project-id";

type CachedJwks = {
  issuer: string;
  jwksUri: string;
  jwks: ReturnType<typeof createRemoteJWKSet>;
};

let cachedJwks: CachedJwks | null = null;

function getJwks(issuer: string, jwksUri: string) {
  if (
    cachedJwks &&
    cachedJwks.issuer === issuer &&
    cachedJwks.jwksUri === jwksUri
  ) {
    return cachedJwks.jwks;
  }
  const jwks = createRemoteJWKSet(new URL(jwksUri));
  cachedJwks = { issuer, jwksUri, jwks };
  return jwks;
}

// Default JWKS location: the `jwks_uri` advertised by the issuer's OIDC
// discovery document. IdPs don't share a JWKS path (Keycloak:
// <issuer>/protocol/openid-connect/certs, Azure AD: .../discovery/v2.0/keys),
// so it can't be derived from the issuer URL. Only successful lookups are
// cached; MCP_AUTH_OIDC_JWKS_URI skips discovery.
const DISCOVERY_TIMEOUT_MS = 5_000;
let cachedDiscovery: { issuer: string; jwksUri: string } | null = null;

async function resolveJwksUri(issuer: string): Promise<string> {
  if (env.MCP_AUTH_OIDC_JWKS_URI) return env.MCP_AUTH_OIDC_JWKS_URI;
  if (cachedDiscovery?.issuer === issuer) return cachedDiscovery.jwksUri;

  // Relative path, so the issuer's own path (e.g. /realms/foo) is kept.
  const discoveryUrl = new URL(
    ".well-known/openid-configuration",
    issuer.endsWith("/") ? issuer : `${issuer}/`,
  );
  let jwksUri: unknown;
  try {
    const res = await fetch(discoveryUrl, {
      signal: AbortSignal.timeout(DISCOVERY_TIMEOUT_MS),
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    jwksUri = ((await res.json()) as { jwks_uri?: unknown }).jwks_uri;
  } catch (err) {
    logger.error("MCP OIDC auth: discovery request failed", {
      discoveryUrl: discoveryUrl.toString(),
      err: err instanceof Error ? err.message : String(err),
    });
    throw new InternalServerError("OIDC provider discovery failed");
  }
  if (typeof jwksUri !== "string" || jwksUri.length === 0) {
    logger.error("MCP OIDC auth: discovery document has no jwks_uri", {
      discoveryUrl: discoveryUrl.toString(),
    });
    throw new InternalServerError("OIDC provider discovery failed");
  }
  cachedDiscovery = { issuer, jwksUri };
  return jwksUri;
}

export function isOidcEnabled(): boolean {
  return (
    env.MCP_AUTH_OIDC_ENABLED === "true" &&
    typeof env.MCP_AUTH_OIDC_ISSUER === "string" &&
    env.MCP_AUTH_OIDC_ISSUER.length > 0
  );
}

export function extractBearerToken(
  authHeader: string | string[] | undefined,
): string | null {
  const value = Array.isArray(authHeader) ? authHeader[0] : authHeader;
  if (!value) return null;
  const match = /^Bearer\s+(.+)$/i.exec(value);
  return match ? match[1].trim() : null;
}

export async function verifyOidcToken(token: string): Promise<JWTPayload> {
  if (!isOidcEnabled() || !env.MCP_AUTH_OIDC_ISSUER) {
    throw new UnauthorizedError("OIDC authentication is not enabled");
  }

  const issuer = env.MCP_AUTH_OIDC_ISSUER;
  const jwksUri = await resolveJwksUri(issuer);

  const jwks = getJwks(issuer, jwksUri);

  try {
    const { payload } = await jwtVerify(token, jwks, {
      issuer,
      audience: env.MCP_AUTH_OIDC_AUDIENCE,
    });
    return payload;
  } catch (err) {
    throw new UnauthorizedError(
      `Invalid OIDC token: ${err instanceof Error ? err.message : "unknown error"}`,
    );
  }
}

function extractPrincipalIdentifier(payload: JWTPayload): string {
  const claim = env.MCP_AUTH_OIDC_USER_CLAIM ?? "email";
  const value = (payload as Record<string, unknown>)[claim];
  if (typeof value !== "string" || value.length === 0) {
    throw new UnauthorizedError(`OIDC token missing required claim '${claim}'`);
  }
  // The `email` claim alone doesn't mean the IdP verified the address, and
  // some IdPs let users set any email. Matching an unverified email to a
  // Langfuse user would let its holder act as that user, which web sign-in
  // prevents by not linking accounts on email alone. Some IdPs send the claim
  // as the string "true".
  if (
    claim === "email" &&
    env.MCP_AUTH_OIDC_REQUIRE_EMAIL_VERIFIED !== "false" &&
    payload.email_verified !== true &&
    (payload as Record<string, unknown>).email_verified !== "true"
  ) {
    throw new UnauthorizedError("OIDC token email is not verified");
  }
  return value;
}

// Opaque message used for both "user does not exist" and "user is not a
// member of the requested project". Distinct messages would let a JWT
// holder enumerate Langfuse user existence by probing arbitrary project
// IDs and comparing responses; keep the failure modes indistinguishable
// to clients. Server-side logs do record which branch fired.
const OIDC_ACCESS_DENIED = "OIDC authentication failed";

// Org-derived fields (plan, rate limits, access-audit opt-in) and the
// authorization context are filled in by the caller from the project's org.
export type OidcIdentity = Omit<
  ServerContext,
  "plan" | "rateLimitOverrides" | "accessAuditLogEnabled"
> & { userId: string };

export async function resolveOidcContextFromRequest(
  req: NextApiRequest,
  token: string,
): Promise<OidcIdentity> {
  const payload = await verifyOidcToken(token);
  const principal = extractPrincipalIdentifier(payload);
  const claim = env.MCP_AUTH_OIDC_USER_CLAIM ?? "email";

  const projectHeader = req.headers[PROJECT_ID_HEADER];
  const projectId = Array.isArray(projectHeader)
    ? projectHeader[0]
    : projectHeader;
  if (!projectId) {
    throw new UnauthorizedError(
      `OIDC authentication requires the '${PROJECT_ID_HEADER}' request header`,
    );
  }

  const user =
    claim === "sub"
      ? await prisma.user.findUnique({
          where: { id: principal },
          select: { id: true },
        })
      : await prisma.user.findUnique({
          // Langfuse stores emails lowercased; IdPs may not.
          where: { email: principal.toLowerCase() },
          select: { id: true },
        });

  if (!user) {
    logger.info("MCP OIDC auth: principal does not match a Langfuse user", {
      claim,
      principal,
      projectId,
    });
    throw new ForbiddenError(OIDC_ACCESS_DENIED);
  }

  const membership = await prisma.projectMembership.findUnique({
    where: { projectId_userId: { projectId, userId: user.id } },
    select: {
      role: true,
      project: { select: { deletedAt: true } },
      organizationMembership: {
        select: {
          orgId: true,
          organization: {
            select: { cloudFreeTierUsageThresholdState: true },
          },
        },
      },
    },
  });

  // A soft-deleted project keeps its memberships; treat it like no membership.
  if (!membership || membership.project.deletedAt !== null) {
    logger.info(
      "MCP OIDC auth: user has no membership for the requested project",
      { userId: user.id, projectId, projectDeleted: !!membership },
    );
    throw new ForbiddenError(OIDC_ACCESS_DENIED);
  }

  // Mirror the BasicAuth path's usage-suspension enforcement so a suspended
  // org cannot bypass the gate by switching MCP clients to OIDC bearer auth.
  // BasicAuth derives this from the API key row's denormalized field; OIDC
  // has no API key, so we read directly from the org's cloud-tier state.
  if (
    membership.organizationMembership.organization
      .cloudFreeTierUsageThresholdState === "BLOCKED"
  ) {
    throw new ForbiddenError(
      "Access suspended: Usage threshold exceeded. Please upgrade your plan.",
    );
  }

  logger.info("MCP request authenticated via OIDC", {
    projectId,
    orgId: membership.organizationMembership.orgId,
    userId: user.id,
    role: membership.role,
  });

  return {
    projectId,
    orgId: membership.organizationMembership.orgId,
    userId: user.id,
    apiKeyId: `oidc:${user.id}`,
    accessLevel: "project",
    publicKey: "oidc",
    userAgent: req.headers["user-agent"],
    authMethod: "oidc",
  };
}
