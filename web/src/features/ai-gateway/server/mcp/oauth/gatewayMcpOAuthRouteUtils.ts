import { ForbiddenError } from "@langfuse/shared";
import { decrypt, encrypt } from "@langfuse/shared/encryption";
import { TRPCError } from "@trpc/server";
import type { NextApiRequest } from "next";
import { z } from "zod/v4";

import { GATEWAY_MCP_DETAIL_TABS } from "@/src/features/ai-gateway/constants/gatewayMcpTabs";
import { getProductBaseUrl } from "@/src/utils/base-url";
import { GatewayMcpOAuthFlowService } from "./gatewayMcpOAuthFlowService";

const BASE_FLOW_COOKIE_NAME = "lf_gw_mcp_flow";
const MAX_CONCURRENT_FLOWS = 4;
const FLOW_COOKIE_MAX_AGE_SECONDS = 10 * 60;

const OAuthFlowCookieEntrySchema = z.object({
  state: z.string().min(1),
  nonce: z.string().min(1),
  orgId: z.string().min(1),
  serverId: z.string().min(1),
  tab: z.enum([
    GATEWAY_MCP_DETAIL_TABS.connect,
    GATEWAY_MCP_DETAIL_TABS.settings,
  ]),
});
export type OAuthFlowCookieEntry = z.infer<typeof OAuthFlowCookieEntrySchema>;

const OAuthFlowCookieJarSchema = z.object({
  v: z.literal(1),
  flows: z.array(OAuthFlowCookieEntrySchema).max(MAX_CONCURRENT_FLOWS),
});

export function isForbiddenError(error: unknown): error is Error {
  return (
    error instanceof ForbiddenError ||
    (error instanceof TRPCError && error.code === "FORBIDDEN")
  );
}

/**
 * Enforces same-origin POST CSRF protections on session-authed JSON API routes:
 * requires `Content-Type: application/json`, rejects non-same-origin
 * `Sec-Fetch-Site`, and requires `Origin` to match the product base URL origin.
 */
export function isSameOriginJsonPost(req: NextApiRequest): boolean {
  const contentType = req.headers["content-type"];
  if (
    typeof contentType !== "string" ||
    !contentType.toLowerCase().startsWith("application/json")
  ) {
    return false;
  }

  const secFetchSite = req.headers["sec-fetch-site"];
  if (
    typeof secFetchSite === "string" &&
    secFetchSite !== "same-origin" &&
    secFetchSite !== "none"
  ) {
    return false;
  }

  const originHeader = req.headers.origin;
  if (typeof originHeader !== "string" || originHeader.length === 0) {
    return false;
  }

  try {
    const requestOrigin = new URL(originHeader).origin;
    const expectedOrigin = getProductBaseUrl().origin;
    return requestOrigin === expectedOrigin;
  } catch {
    return false;
  }
}

/**
 * Parses a query parameter strictly: rejects duplicate parameter arrays
 * (RFC 6749 §3.1 / RFC 9207 §2.4) and distinguishes absent from empty strings.
 */
export function parseSingleQueryParam(
  value: string | string[] | undefined,
): { ok: true; present: boolean; value: string | undefined } | { ok: false } {
  if (Array.isArray(value)) {
    return { ok: false };
  }
  if (value === undefined) {
    return { ok: true, present: false, value: undefined };
  }
  return { ok: true, present: true, value };
}

/** @internal */
export function getFlowCookieName(): string {
  const isHttps =
    new URL(GatewayMcpOAuthFlowService.getCallbackUrl()).protocol === "https:";
  return isHttps ? `__Secure-${BASE_FLOW_COOKIE_NAME}` : BASE_FLOW_COOKIE_NAME;
}

export function readFlowCookieEntries(
  req: NextApiRequest,
): OAuthFlowCookieEntry[] {
  const raw = req.cookies[getFlowCookieName()];
  if (!raw) return [];
  try {
    const decrypted = decrypt(raw);
    const parsed = OAuthFlowCookieJarSchema.safeParse(JSON.parse(decrypted));
    return parsed.success ? parsed.data.flows : [];
  } catch {
    return [];
  }
}

export function serializeFlowCookieEntries(
  entries: readonly OAuthFlowCookieEntry[],
): string {
  const callbackUrl = new URL(GatewayMcpOAuthFlowService.getCallbackUrl());
  const isHttps = callbackUrl.protocol === "https:";
  const cookiePath = callbackUrl.pathname.replace(/\/callback$/, "") || "/";
  const name = getFlowCookieName();
  const bounded = entries.slice(-MAX_CONCURRENT_FLOWS);

  const value =
    bounded.length > 0
      ? encodeURIComponent(encrypt(JSON.stringify({ v: 1, flows: bounded })))
      : "";
  const maxAge = bounded.length > 0 ? FLOW_COOKIE_MAX_AGE_SECONDS : 0;

  return [
    `${name}=${value}`,
    `Path=${cookiePath}`,
    "HttpOnly",
    "SameSite=Lax",
    `Max-Age=${maxAge}`,
    ...(isHttps ? ["Secure"] : []),
  ].join("; ");
}
