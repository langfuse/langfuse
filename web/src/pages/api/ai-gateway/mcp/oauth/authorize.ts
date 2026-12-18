import { InvalidRequestError, LangfuseNotFoundError } from "@langfuse/shared";
import { prisma } from "@langfuse/shared/src/db";
import { logger } from "@langfuse/shared/src/server";
import type { NextApiRequest, NextApiResponse } from "next";
import { z } from "zod/v4";

import type { GatewayMcpOAuthErrorCode } from "@/src/features/ai-gateway/constants/gatewayMcpOAuthErrors";
import { GATEWAY_MCP_DETAIL_TABS } from "@/src/features/ai-gateway/constants/gatewayMcpTabs";
import { buildGatewayMcpServerPath } from "@/src/features/ai-gateway/fns/gatewayUrls/buildGatewayMcpServerPath";
import { requireGatewayMcpEnabledForOrganization } from "@/src/features/ai-gateway/server/availability";
import { requireGatewayMcpInvoke } from "@/src/features/ai-gateway/server/gatewayAccess";
import {
  isForbiddenError,
  isSameOriginJsonPost,
  sanitizeMcpOAuthReturnPath,
  serializeFlowCookie,
} from "@/src/features/ai-gateway/server/mcp/oauth/gatewayMcpOAuthProtocol";
import { GatewayMcpOAuthService } from "@/src/features/ai-gateway/server/mcp/oauth/gatewayMcpOAuthService";
import { rejectIfGatewayMcpOAuthRateLimited } from "@/src/features/ai-gateway/server/resolve/gatewayRateLimit";
import { getServerAuthSession } from "@/src/server/auth";
import { getSafeRedirectPath } from "@/src/utils/redirect";

const AuthorizeBodySchema = z.object({
  orgId: z.string().trim().min(1),
  serverId: z.string().trim().min(1),
  tab: z
    .enum([GATEWAY_MCP_DETAIL_TABS.connect, GATEWAY_MCP_DETAIL_TABS.settings])
    .optional(),
  returnPath: z.string().trim().min(1).max(512).optional(),
});

export default async function handler(
  req: NextApiRequest,
  res: NextApiResponse,
) {
  if (req.method !== "POST") {
    res.setHeader("Allow", "POST");
    res.status(405).json({ error: "Method not allowed" });
    return;
  }

  res.setHeader("Cache-Control", "no-store");

  if (!isSameOriginJsonPost(req)) {
    res.status(403).json({ error: "Cross-origin or non-JSON request blocked" });
    return;
  }

  const parsedBody = AuthorizeBodySchema.safeParse(req.body);
  if (!parsedBody.success) {
    res.status(400).json({ error: "Missing orgId or serverId parameter" });
    return;
  }

  const { orgId, serverId } = parsedBody.data;
  const returnTab = parsedBody.data.tab ?? GATEWAY_MCP_DETAIL_TABS.connect;
  const safeReturnPath = sanitizeMcpOAuthReturnPath(
    orgId,
    parsedBody.data.returnPath,
  );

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

  const rateLimitScope = session.user.organizations.find(
    (o) => o.id === orgId,
  ) ?? {
    id: `user:${session.user.id}`,
    plan: session.user.organizations[0]?.plan ?? ("cloud:hobby" as const),
    cloudConfig: null,
  };
  if (await rejectIfGatewayMcpOAuthRateLimited(res, rateLimitScope)) {
    return;
  }

  try {
    const { authorizationUrl, browserNonce, state } =
      await new GatewayMcpOAuthService(prisma).startAuthorization({
        organizationId: orgId,
        serverId,
        returnPath: safeReturnPath,
        session: orgSession,
      });

    res.setHeader(
      "Set-Cookie",
      serializeFlowCookie({
        state,
        nonce: browserNonce,
        orgId,
        serverId,
        tab: returnTab,
        ...(safeReturnPath ? { returnPath: safeReturnPath } : {}),
      }),
    );
    res.status(200).json({ authorizationUrl });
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
    const basePath =
      safeReturnPath ??
      buildGatewayMcpServerPath(orgId, serverId, {
        tab: returnTab,
      });
    const separator = basePath.includes("?") ? "&" : "?";
    const serverParam = safeReturnPath
      ? `&oauth_server=${encodeURIComponent(serverId)}`
      : "";
    res.status(200).json({
      redirectUrl: getSafeRedirectPath(
        `${basePath}${separator}oauth_status=error&oauth_error=${errorCode}${serverParam}`,
      ),
    });
  }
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
