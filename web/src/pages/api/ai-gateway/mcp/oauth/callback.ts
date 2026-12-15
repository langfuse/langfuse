import { ForbiddenError, InvalidRequestError } from "@langfuse/shared";
import { decrypt } from "@langfuse/shared/encryption";
import { prisma } from "@langfuse/shared/src/db";
import { logger } from "@langfuse/shared/src/server";
import { TRPCError } from "@trpc/server";
import type { NextApiRequest, NextApiResponse } from "next";
import { z } from "zod/v4";

import { GATEWAY_MCP_DETAIL_TABS } from "@/src/features/ai-gateway/constants/gatewayMcpTabs";
import { GATEWAY_PAGE_SLUGS } from "@/src/features/ai-gateway/constants/gatewayPageSlugs";
import { buildGatewayMcpServerPath } from "@/src/features/ai-gateway/fns/gatewayUrls/buildGatewayMcpServerPath";
import { buildGatewayPagePath } from "@/src/features/ai-gateway/fns/gatewayUrls/buildGatewayPagePath";
import {
  GATEWAY_MCP_FLOW_COOKIE_NAME,
  GatewayMcpOAuthService,
} from "@/src/features/ai-gateway/server/mcp/oauth/gatewayMcpOAuthService";
import { rejectIfGatewaySessionRateLimited } from "@/src/features/ai-gateway/server/resolve/gatewayRateLimit";
import { getServerAuthSession } from "@/src/server/auth";
import { getSafeRedirectPath } from "@/src/utils/redirect";

const OAuthCookiePayloadSchema = z.object({
  nonce: z.string().min(1),
  orgId: z.string().min(1),
  serverId: z.string().min(1),
  tab: z.enum([
    GATEWAY_MCP_DETAIL_TABS.connect,
    GATEWAY_MCP_DETAIL_TABS.settings,
  ]),
});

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

  const rawCookie = readCookie(
    req.headers.cookie,
    GATEWAY_MCP_FLOW_COOKIE_NAME,
  );
  const parsedCookie = parseFlowCookie(rawCookie);
  const org = parsedCookie
    ? session.user.organizations.find((o) => o.id === parsedCookie.orgId)
    : undefined;
  if (org && (await rejectIfGatewaySessionRateLimited(res, org))) {
    return;
  }

  res.setHeader(
    "Set-Cookie",
    GatewayMcpOAuthService.serializeFlowCookieHeader("", 0),
  );

  const browserNonce = parsedCookie?.nonce ?? null;
  const stateParam = firstQueryParam(req.query.state);
  const codeParam = firstQueryParam(req.query.code);
  const errorParam = firstQueryParam(req.query.error);
  const issParam = firstQueryParam(req.query.iss);

  try {
    const { redirectPath } = await new GatewayMcpOAuthService(
      prisma,
    ).completeCallback({
      stateParam,
      codeParam,
      errorParam,
      issParam,
      browserNonce,
      session: { ...session, user: session.user, orgId: "" },
    });

    res.redirect(302, getSafeRedirectPath(redirectPath));
  } catch (error) {
    if (
      error instanceof ForbiddenError ||
      (error instanceof TRPCError && error.code === "FORBIDDEN")
    ) {
      res.status(403).json({ error: error.message });
      return;
    }
    if (error instanceof InvalidRequestError) {
      const fallbackPath = buildStateInvalidRedirectPath({
        cookie: parsedCookie,
        userOrganizations: session.user.organizations ?? [],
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

function buildStateInvalidRedirectPath(params: {
  cookie: z.infer<typeof OAuthCookiePayloadSchema> | null;
  userOrganizations: ReadonlyArray<{ id: string }>;
}): string {
  const memberOrgIds = new Set(params.userOrganizations.map((org) => org.id));
  if (params.cookie && memberOrgIds.has(params.cookie.orgId)) {
    const serverPath = buildGatewayMcpServerPath(
      params.cookie.orgId,
      params.cookie.serverId,
      { tab: params.cookie.tab },
    );
    const separator = serverPath.includes("?") ? "&" : "?";
    return `${serverPath}${separator}oauth_status=error&oauth_error=state_invalid`;
  }
  const firstOrgId = params.userOrganizations[0]?.id;
  if (firstOrgId) {
    return buildGatewayPagePath(firstOrgId, GATEWAY_PAGE_SLUGS.mcp);
  }
  return "/";
}

function parseFlowCookie(
  rawCookie: string | null,
): z.infer<typeof OAuthCookiePayloadSchema> | null {
  if (!rawCookie) return null;
  try {
    const decrypted = decrypt(rawCookie);
    const parsed = OAuthCookiePayloadSchema.safeParse(JSON.parse(decrypted));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

function firstQueryParam(value: string | string[] | undefined): string | null {
  if (typeof value === "string" && value.length > 0) {
    return value;
  }
  return null;
}

function readCookie(
  cookieHeader: string | undefined,
  name: string,
): string | null {
  if (!cookieHeader) return null;
  for (const part of cookieHeader.split(";")) {
    const separatorIndex = part.indexOf("=");
    if (separatorIndex === -1) continue;
    const key = part.slice(0, separatorIndex).trim();
    if (key !== name) continue;
    const rawValue = part.slice(separatorIndex + 1).trim();
    try {
      return decodeURIComponent(rawValue);
    } catch {
      return null;
    }
  }
  return null;
}
