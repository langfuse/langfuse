import { InvalidRequestError } from "@langfuse/shared";
import { prisma } from "@langfuse/shared/src/db";
import { logger } from "@langfuse/shared/src/server";
import type { NextApiRequest, NextApiResponse } from "next";

import { GATEWAY_PAGE_SLUGS } from "@/src/features/ai-gateway/constants/gatewayPageSlugs";
import { buildGatewayMcpServerPath } from "@/src/features/ai-gateway/fns/gatewayUrls/buildGatewayMcpServerPath";
import { buildGatewayPagePath } from "@/src/features/ai-gateway/fns/gatewayUrls/buildGatewayPagePath";
import {
  isForbiddenError,
  type OAuthFlowCookie,
  parseSingleQueryParam,
  readFlowCookie,
  serializeFlowCookie,
} from "@/src/features/ai-gateway/server/mcp/oauth/gatewayMcpOAuthProtocol";
import { GatewayMcpOAuthService } from "@/src/features/ai-gateway/server/mcp/oauth/gatewayMcpOAuthService";
import { rejectIfGatewayMcpOAuthRateLimited } from "@/src/features/ai-gateway/server/resolve/gatewayRateLimit";
import { getServerAuthSession } from "@/src/server/auth";
import { getSafeRedirectPath } from "@/src/utils/redirect";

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

  const session = await getServerAuthSession({ req, res });
  if (!session?.user) {
    res.status(401).json({ error: "Authentication required" });
    return;
  }

  const parsedState = parseSingleQueryParam(req.query.state);
  const parsedCode = parseSingleQueryParam(req.query.code);
  const parsedError = parseSingleQueryParam(req.query.error);
  const parsedIss = parseSingleQueryParam(req.query.iss);

  const flowCookie = readFlowCookie(req);
  const stateParam =
    parsedState.ok && parsedState.value && parsedState.value.length > 0
      ? parsedState.value
      : null;
  const matchedCookie =
    flowCookie && stateParam && flowCookie.state === stateParam
      ? flowCookie
      : null;

  const matchedOrg = matchedCookie
    ? session.user.organizations.find((o) => o.id === matchedCookie.orgId)
    : undefined;
  const rateLimitScope = matchedOrg ?? {
    id: `user:${session.user.id}`,
    plan: session.user.organizations[0]?.plan ?? ("cloud:hobby" as const),
    cloudConfig: null,
  };
  if (await rejectIfGatewayMcpOAuthRateLimited(res, rateLimitScope)) {
    return;
  }

  if (matchedCookie) {
    res.setHeader("Set-Cookie", serializeFlowCookie(null));
  }

  // RFC 6749 §3.1 / RFC 9207 §2.4: reject duplicate query parameters.
  if (!parsedState.ok || !parsedCode.ok || !parsedError.ok || !parsedIss.ok) {
    res.redirect(
      302,
      getSafeRedirectPath(
        buildErrorRedirectPath({
          cookie: matchedCookie ?? flowCookie,
          userOrganizations: session.user.organizations ?? [],
          errorCode: !parsedIss.ok ? "issuer_mismatch" : "state_invalid",
        }),
      ),
    );
    return;
  }

  const codeParam =
    parsedCode.value && parsedCode.value.length > 0 ? parsedCode.value : null;
  const errorParam =
    parsedError.value && parsedError.value.length > 0
      ? parsedError.value
      : null;
  const issParam = parsedIss.present ? (parsedIss.value ?? "") : undefined;

  try {
    const { redirectPath } = await new GatewayMcpOAuthService(
      prisma,
    ).completeCallback({
      stateParam,
      codeParam,
      errorParam,
      issParam,
      browserNonce: matchedCookie?.nonce ?? null,
      session: { ...session, user: session.user, orgId: "" },
    });

    res.redirect(302, getSafeRedirectPath(redirectPath));
  } catch (error) {
    if (isForbiddenError(error)) {
      res.status(403).json({ error: error.message });
      return;
    }
    if (error instanceof InvalidRequestError) {
      res.redirect(
        302,
        getSafeRedirectPath(
          buildErrorRedirectPath({
            cookie: matchedCookie ?? flowCookie,
            userOrganizations: session.user.organizations ?? [],
            errorCode: "state_invalid",
          }),
        ),
      );
      return;
    }
    logger.error("MCP OAuth callback failed unexpectedly", {
      errorName: error instanceof Error ? error.name : "UnknownError",
    });
    res.status(500).json({ error: "OAuth callback failed" });
  }
}

function buildErrorRedirectPath(params: {
  cookie: OAuthFlowCookie | null;
  userOrganizations: ReadonlyArray<{ id: string }>;
  errorCode: string;
}): string {
  const memberOrgIds = new Set(params.userOrganizations.map((org) => org.id));
  if (params.cookie && memberOrgIds.has(params.cookie.orgId)) {
    const basePath =
      params.cookie.returnPath ??
      buildGatewayMcpServerPath(params.cookie.orgId, params.cookie.serverId, {
        tab: params.cookie.tab,
      });
    const separator = basePath.includes("?") ? "&" : "?";
    const serverParam = params.cookie.returnPath
      ? `&oauth_server=${encodeURIComponent(params.cookie.serverId)}`
      : "";
    return `${basePath}${separator}oauth_status=error&oauth_error=${params.errorCode}${serverParam}`;
  }
  const firstOrgId = params.userOrganizations[0]?.id;
  if (firstOrgId) {
    return buildGatewayPagePath(firstOrgId, GATEWAY_PAGE_SLUGS.mcp);
  }
  return "/";
}
