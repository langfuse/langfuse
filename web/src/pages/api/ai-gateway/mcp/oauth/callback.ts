import { InvalidRequestError } from "@langfuse/shared";
import { prisma } from "@langfuse/shared/src/db";
import { logger } from "@langfuse/shared/src/server";
import type { NextApiRequest, NextApiResponse } from "next";

import { GATEWAY_PAGE_SLUGS } from "@/src/features/ai-gateway/constants/gatewayPageSlugs";
import { buildGatewayMcpServerPath } from "@/src/features/ai-gateway/fns/gatewayUrls/buildGatewayMcpServerPath";
import { buildGatewayPagePath } from "@/src/features/ai-gateway/fns/gatewayUrls/buildGatewayPagePath";
import {
  isForbiddenError,
  type OAuthFlowCookieEntry,
  parseSingleQueryParam,
  readFlowCookieEntries,
  serializeFlowCookieEntries,
} from "@/src/features/ai-gateway/server/mcp/oauth/gatewayMcpOAuthRouteUtils";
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

  const entries = readFlowCookieEntries(req);
  const stateParam =
    parsedState.ok && parsedState.value && parsedState.value.length > 0
      ? parsedState.value
      : null;
  const matchedEntry = stateParam
    ? (entries.find((entry) => entry.state === stateParam) ?? null)
    : null;

  const matchedOrg = matchedEntry
    ? session.user.organizations.find((o) => o.id === matchedEntry.orgId)
    : undefined;
  const rateLimitScope = matchedOrg ?? {
    id: `user:${session.user.id}`,
    plan: session.user.organizations[0]?.plan ?? ("cloud:hobby" as const),
    cloudConfig: null,
  };
  if (await rejectIfGatewayMcpOAuthRateLimited(res, rateLimitScope)) {
    return;
  }

  if (matchedEntry) {
    res.setHeader(
      "Set-Cookie",
      serializeFlowCookieEntries(
        entries.filter((entry) => entry.state !== matchedEntry.state),
      ),
    );
  }

  // RFC 6749 §3.1 / RFC 9207 §2.4: reject duplicate query parameters.
  if (!parsedState.ok || !parsedCode.ok || !parsedError.ok || !parsedIss.ok) {
    const fallbackPath = buildErrorRedirectPath({
      entry: matchedEntry,
      userOrganizations: session.user.organizations ?? [],
      errorCode: !parsedIss.ok ? "issuer_mismatch" : "state_invalid",
    });
    res.redirect(302, getSafeRedirectPath(fallbackPath));
    return;
  }

  const codeParam =
    parsedCode.value && parsedCode.value.length > 0 ? parsedCode.value : null;
  const errorParam =
    parsedError.value && parsedError.value.length > 0
      ? parsedError.value
      : null;
  // Preserve empty `iss=""` as `""` (not undefined) so RFC 9207 rejects it.
  const issParam = parsedIss.present ? (parsedIss.value ?? "") : undefined;

  try {
    const { redirectPath } = await new GatewayMcpOAuthService(
      prisma,
    ).completeCallback({
      stateParam,
      codeParam,
      errorParam,
      issParam,
      browserNonce: matchedEntry?.nonce ?? null,
      session: { ...session, user: session.user, orgId: "" },
    });

    res.redirect(302, getSafeRedirectPath(redirectPath));
  } catch (error) {
    if (isForbiddenError(error)) {
      res.status(403).json({ error: error.message });
      return;
    }
    if (error instanceof InvalidRequestError) {
      const fallbackPath = buildErrorRedirectPath({
        entry: matchedEntry,
        userOrganizations: session.user.organizations ?? [],
        errorCode: "state_invalid",
      });
      res.redirect(302, getSafeRedirectPath(fallbackPath));
      return;
    }
    logger.error("MCP OAuth callback failed unexpectedly", {
      errorName: error instanceof Error ? error.name : "UnknownError",
    });
    res.status(500).json({ error: "OAuth callback failed" });
  }
}

function buildErrorRedirectPath(params: {
  entry: OAuthFlowCookieEntry | null;
  userOrganizations: ReadonlyArray<{ id: string }>;
  errorCode: string;
}): string {
  const memberOrgIds = new Set(params.userOrganizations.map((org) => org.id));
  if (params.entry && memberOrgIds.has(params.entry.orgId)) {
    const serverPath = buildGatewayMcpServerPath(
      params.entry.orgId,
      params.entry.serverId,
      { tab: params.entry.tab },
    );
    const separator = serverPath.includes("?") ? "&" : "?";
    return `${serverPath}${separator}oauth_status=error&oauth_error=${params.errorCode}`;
  }
  const firstOrgId = params.userOrganizations[0]?.id;
  if (firstOrgId) {
    return buildGatewayPagePath(firstOrgId, GATEWAY_PAGE_SLUGS.mcp);
  }
  return "/";
}
