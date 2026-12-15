import {
  ForbiddenError,
  InvalidRequestError,
  LangfuseNotFoundError,
} from "@langfuse/shared";
import { encrypt } from "@langfuse/shared/encryption";
import { prisma } from "@langfuse/shared/src/db";
import { logger } from "@langfuse/shared/src/server";
import { TRPCError } from "@trpc/server";
import type { NextApiRequest, NextApiResponse } from "next";

import type { GatewayMcpOAuthErrorCode } from "@/src/features/ai-gateway/constants/gatewayMcpOAuthErrors";
import { GATEWAY_MCP_DETAIL_TABS } from "@/src/features/ai-gateway/constants/gatewayMcpTabs";
import { buildGatewayMcpServerPath } from "@/src/features/ai-gateway/fns/gatewayUrls/buildGatewayMcpServerPath";
import { requireGatewayMcpEnabledForOrganization } from "@/src/features/ai-gateway/server/availability";
import { requireGatewayMcpInvoke } from "@/src/features/ai-gateway/server/gatewayAccess";
import { GatewayMcpOAuthService } from "@/src/features/ai-gateway/server/mcp/oauth/gatewayMcpOAuthService";
import { rejectIfGatewaySessionRateLimited } from "@/src/features/ai-gateway/server/resolve/gatewayRateLimit";
import { getServerAuthSession } from "@/src/server/auth";
import { getSafeRedirectPath } from "@/src/utils/redirect";

const COOKIE_MAX_AGE_SECONDS = 10 * 60;

export default async function handler(
  req: NextApiRequest,
  res: NextApiResponse,
) {
  if (req.method !== "GET") {
    res.setHeader("Allow", "GET");
    res.status(405).json({ error: "Method not allowed" });
    return;
  }

  res.setHeader("Cache-Control", "no-store");

  const orgId = firstQueryParam(req.query.orgId);
  const serverId = firstQueryParam(req.query.serverId);
  const returnTab =
    firstQueryParam(req.query.tab) === GATEWAY_MCP_DETAIL_TABS.settings
      ? GATEWAY_MCP_DETAIL_TABS.settings
      : GATEWAY_MCP_DETAIL_TABS.connect;

  if (!orgId || !serverId) {
    res.status(400).json({ error: "Missing orgId or serverId parameter" });
    return;
  }

  const session = await getServerAuthSession({ req, res });
  if (!session?.user) {
    res.status(401).json({ error: "Authentication required" });
    return;
  }

  const orgSession = { ...session, user: session.user, orgId };

  try {
    requireGatewayMcpEnabledForOrganization(orgId);
    requireGatewayMcpInvoke({ session: orgSession, orgId });
  } catch (error) {
    if (isForbiddenError(error)) {
      res.status(403).json({ error: error.message });
      return;
    }
    throw error;
  }

  const org = session.user.organizations.find((o) => o.id === orgId);
  if (org && (await rejectIfGatewaySessionRateLimited(res, org))) {
    return;
  }

  try {
    const { authorizationUrl, browserNonce, state } =
      await new GatewayMcpOAuthService(prisma).startAuthorization({
        organizationId: orgId,
        serverId,
        session: orgSession,
      });

    const encryptedPayload = encrypt(
      JSON.stringify({
        nonce: browserNonce,
        orgId,
        serverId,
        tab: returnTab,
      }),
    );
    res.setHeader(
      "Set-Cookie",
      GatewayMcpOAuthService.serializeFlowCookieHeader(
        encodeURIComponent(encryptedPayload),
        COOKIE_MAX_AGE_SECONDS,
        state,
      ),
    );
    res.redirect(302, authorizationUrl);
  } catch (error) {
    if (isForbiddenError(error)) {
      res.status(403).json({ error: error.message });
      return;
    }
    if (error instanceof LangfuseNotFoundError) {
      res.status(404).json({ error: error.message });
      return;
    }

    logger.warn("MCP OAuth authorization initiation failed", {
      organizationId: orgId,
      serverId,
      errorName: error instanceof Error ? error.name : "UnknownError",
    });

    const errorCode = classifyStartError(error);
    const serverPath = buildGatewayMcpServerPath(orgId, serverId, {
      tab: returnTab,
    });
    const separator = serverPath.includes("?") ? "&" : "?";
    res.redirect(
      302,
      getSafeRedirectPath(
        `${serverPath}${separator}oauth_status=error&oauth_error=${errorCode}`,
      ),
    );
  }
}

function isForbiddenError(error: unknown): error is Error {
  return (
    error instanceof ForbiddenError ||
    (error instanceof TRPCError && error.code === "FORBIDDEN")
  );
}

function firstQueryParam(value: string | string[] | undefined): string | null {
  if (typeof value === "string" && value.trim().length > 0) {
    return value.trim();
  }
  return null;
}

const START_ERROR_PATTERNS: ReadonlyArray<[string, GatewayMcpOAuthErrorCode]> =
  [
    ["pkce", "pkce_unsupported"],
    ["does not support client id metadata", "registration_unsupported"],
    ["dynamic client registration", "registration_failed"],
    ["discovered oauth", "discovery_failed"],
    ["issuer", "issuer_mismatch"],
    ["discover", "discovery_failed"],
    ["metadata", "discovery_failed"],
  ];

function classifyStartError(error: unknown): GatewayMcpOAuthErrorCode {
  if (!(error instanceof InvalidRequestError)) return "oauth_failed";
  const msg = error.message.toLowerCase();
  return (
    START_ERROR_PATTERNS.find(([needle]) => msg.includes(needle))?.[1] ??
    "oauth_failed"
  );
}
