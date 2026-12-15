import { ForbiddenError, LangfuseNotFoundError } from "@langfuse/shared";
import type { NextApiRequest, NextApiResponse } from "next";
import { beforeEach, describe, expect, it, vi } from "vitest";

const {
  mockGetServerAuthSession,
  mockRequireGatewayMcpEnabled,
  mockIsGatewayMcpEnabled,
  mockRequireGatewayMcpInvoke,
  mockRejectIfRateLimited,
  mockStartAuthorization,
  mockCompleteCallback,
  mockProductBaseUrl,
} = vi.hoisted(() => ({
  mockGetServerAuthSession: vi.fn(),
  mockRequireGatewayMcpEnabled: vi.fn(),
  mockIsGatewayMcpEnabled: vi.fn(() => true),
  mockRequireGatewayMcpInvoke: vi.fn(),
  mockRejectIfRateLimited: vi.fn<
    (res: NextApiResponse, scope: unknown) => Promise<boolean>
  >(async () => false),
  mockStartAuthorization: vi.fn(),
  mockCompleteCallback: vi.fn(),
  mockProductBaseUrl: { current: "https://cloud.langfuse.com" },
}));

vi.mock("@/src/server/auth", () => ({
  getServerAuthSession: mockGetServerAuthSession,
}));

vi.mock("@/src/features/ai-gateway/server/availability", () => ({
  requireGatewayMcpEnabledForOrganization: mockRequireGatewayMcpEnabled,
}));

vi.mock("@/src/features/ai-gateway/fns/isGatewayMcpEnabled", () => ({
  isGatewayMcpEnabled: mockIsGatewayMcpEnabled,
}));

vi.mock("@/src/features/ai-gateway/server/gatewayAccess", () => ({
  requireGatewayMcpInvoke: mockRequireGatewayMcpInvoke,
}));

vi.mock("@/src/features/ai-gateway/server/resolve/gatewayRateLimit", () => ({
  rejectIfGatewayMcpOAuthRateLimited: mockRejectIfRateLimited,
}));

vi.mock("@/src/utils/base-url", () => ({
  getProductBaseUrl: () => new URL(mockProductBaseUrl.current),
}));

import type * as GatewayMcpOAuthServiceModule from "@/src/features/ai-gateway/server/mcp/oauth/gatewayMcpOAuthService";

vi.mock(
  "@/src/features/ai-gateway/server/mcp/oauth/gatewayMcpOAuthService",
  async (importOriginal) => {
    const original =
      await importOriginal<typeof GatewayMcpOAuthServiceModule>();
    return {
      ...original,
      GatewayMcpOAuthService: class extends original.GatewayMcpOAuthService {
        override startAuthorization = mockStartAuthorization;
        override completeCallback = mockCompleteCallback;
      },
    };
  },
);

import {
  getFlowCookieName,
  serializeFlowCookieEntries,
} from "@/src/features/ai-gateway/server/mcp/oauth/gatewayMcpOAuthRouteUtils";
import authorizeHandler from "@/src/pages/api/ai-gateway/mcp/oauth/authorize";
import callbackHandler from "@/src/pages/api/ai-gateway/mcp/oauth/callback";
import clientMetadataHandler from "@/src/pages/api/ai-gateway/mcp/oauth/client-metadata.json";

function createMockReqRes(params: {
  method?: string;
  headers?: Record<string, string>;
  query?: Record<string, string | string[]>;
  body?: unknown;
  cookies?: Record<string, string>;
}) {
  const headers = new Map<string, string>();
  let statusCode = 200;
  let jsonBody: unknown = undefined;
  let redirectLocation: string | null = null;

  const req = {
    method: params.method ?? "GET",
    headers: params.headers ?? {},
    query: params.query ?? {},
    body: params.body,
    cookies: params.cookies ?? {},
  } as unknown as NextApiRequest;

  const res = {
    setHeader: vi.fn((key: string, value: string) => {
      headers.set(key.toLowerCase(), value);
      return res;
    }),
    status: vi.fn((code: number) => {
      statusCode = code;
      return res;
    }),
    json: vi.fn((body: unknown) => {
      jsonBody = body;
      return res;
    }),
    send: vi.fn((body: unknown) => {
      jsonBody = typeof body === "string" ? JSON.parse(body) : body;
      return res;
    }),
    end: vi.fn(() => res),
    redirect: vi.fn((code: number, location: string) => {
      statusCode = code;
      redirectLocation = location;
      return res;
    }),
  } as unknown as NextApiResponse;

  return {
    req,
    res,
    getStatus: () => statusCode,
    getJson: () => jsonBody,
    getRedirect: () => redirectLocation,
    getHeader: (key: string) => headers.get(key.toLowerCase()),
  };
}

const authedSession = {
  user: {
    id: "user-1",
    organizations: [{ id: "org-1", plan: "cloud:pro", role: "MEMBER" }],
  },
};

describe("MCP OAuth HTTP routes", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockProductBaseUrl.current = "https://cloud.langfuse.com";
    mockIsGatewayMcpEnabled.mockReturnValue(true);
    mockGetServerAuthSession.mockResolvedValue(authedSession);
    mockRejectIfRateLimited.mockResolvedValue(false);
  });

  describe("POST /api/ai-gateway/mcp/oauth/authorize", () => {
    it("rejects GET (405) and cross-origin or non-JSON POST (403)", async () => {
      const getCase = createMockReqRes({ method: "GET" });
      await authorizeHandler(getCase.req, getCase.res);
      expect(getCase.getStatus()).toBe(405);
      expect(getCase.getHeader("allow")).toBe("POST");

      const crossOrigin = createMockReqRes({
        method: "POST",
        headers: {
          "content-type": "application/json",
          origin: "https://evil.example",
          "sec-fetch-site": "cross-site",
        },
        body: { orgId: "org-1", serverId: "srv-1" },
      });
      await authorizeHandler(crossOrigin.req, crossOrigin.res);
      expect(crossOrigin.getStatus()).toBe(403);

      const formPost = createMockReqRes({
        method: "POST",
        headers: {
          "content-type": "application/x-www-form-urlencoded",
          origin: "https://cloud.langfuse.com",
        },
        body: { orgId: "org-1", serverId: "srv-1" },
      });
      await authorizeHandler(formPost.req, formPost.res);
      expect(formPost.getStatus()).toBe(403);
    });

    it("enforces 401 unauthenticated, 403 RBAC, 404 not found, and 429 rate limit", async () => {
      const baseHeaders = {
        "content-type": "application/json",
        origin: "https://cloud.langfuse.com",
        "sec-fetch-site": "same-origin",
      };

      mockGetServerAuthSession.mockResolvedValueOnce(null);
      const unauth = createMockReqRes({
        method: "POST",
        headers: baseHeaders,
        body: { orgId: "org-1", serverId: "srv-1" },
      });
      await authorizeHandler(unauth.req, unauth.res);
      expect(unauth.getStatus()).toBe(401);

      mockRequireGatewayMcpInvoke.mockImplementationOnce(() => {
        throw new ForbiddenError("VIEWER cannot invoke");
      });
      const forbidden = createMockReqRes({
        method: "POST",
        headers: baseHeaders,
        body: { orgId: "org-1", serverId: "srv-1" },
      });
      await authorizeHandler(forbidden.req, forbidden.res);
      expect(forbidden.getStatus()).toBe(403);

      mockRejectIfRateLimited.mockImplementationOnce(async (res) => {
        res.status(429).json({ error: "Rate limited" });
        return true;
      });
      const limited = createMockReqRes({
        method: "POST",
        headers: baseHeaders,
        body: { orgId: "org-1", serverId: "srv-1" },
      });
      await authorizeHandler(limited.req, limited.res);
      expect(limited.getStatus()).toBe(429);
      expect(mockStartAuthorization).not.toHaveBeenCalled();

      mockStartAuthorization.mockRejectedValueOnce(
        new LangfuseNotFoundError("MCP server not found"),
      );
      const missing = createMockReqRes({
        method: "POST",
        headers: baseHeaders,
        body: { orgId: "org-1", serverId: "srv-404" },
      });
      await authorizeHandler(missing.req, missing.res);
      expect(missing.getStatus()).toBe(404);
    });

    it("returns authorizationUrl and sets a single __Secure- HttpOnly flow cookie on HTTPS", async () => {
      mockStartAuthorization.mockResolvedValueOnce({
        authorizationUrl: "https://auth.example.com/authorize?state=s1",
        browserNonce: "nonce-1",
        state: "state-1",
      });

      const ok = createMockReqRes({
        method: "POST",
        headers: {
          "content-type": "application/json",
          origin: "https://cloud.langfuse.com",
          "sec-fetch-site": "same-origin",
        },
        body: { orgId: "org-1", serverId: "srv-1", tab: "connect" },
      });
      await authorizeHandler(ok.req, ok.res);
      expect(ok.getStatus()).toBe(200);
      expect(ok.getJson()).toEqual({
        authorizationUrl: "https://auth.example.com/authorize?state=s1",
      });
      const setCookie = ok.getHeader("set-cookie") ?? "";
      expect(setCookie).toContain("__Secure-lf_gw_mcp_flow=");
      expect(setCookie).toContain("HttpOnly");
      expect(setCookie).toContain("SameSite=Lax");
      expect(setCookie).toContain("Secure");
      expect(setCookie).toContain("Path=/api/ai-gateway/mcp/oauth");
    });
  });

  describe("GET /api/ai-gateway/mcp/oauth/callback", () => {
    it('rejects duplicate iss and preserves empty iss="" for RFC 9207 validation', async () => {
      const cookieHeader = serializeFlowCookieEntries([
        {
          state: "state-1",
          nonce: "nonce-1",
          orgId: "org-1",
          serverId: "srv-1",
          tab: "connect",
        },
      ]);
      const rawCookieVal = decodeURIComponent(
        cookieHeader.split(";")[0]!.split("=").slice(1).join("="),
      );
      const cookies = { [getFlowCookieName()]: rawCookieVal };

      // Duplicate iss param must redirect with issuer_mismatch without calling completeCallback.
      const dupIss = createMockReqRes({
        method: "GET",
        query: {
          state: "state-1",
          code: "code-1",
          iss: ["https://as-a.example", "https://as-b.example"],
        },
        cookies,
      });
      await callbackHandler(dupIss.req, dupIss.res);
      expect(dupIss.getStatus()).toBe(302);
      expect(dupIss.getRedirect()).toContain("oauth_error=issuer_mismatch");
      expect(mockCompleteCallback).not.toHaveBeenCalled();

      // Empty iss="" must be forwarded as "" (not undefined) so RFC 9207 rejects it.
      mockCompleteCallback.mockResolvedValueOnce({
        redirectPath:
          "/organization/org-1/ai-gateway/mcp/srv-1?tab=connect&oauth_status=error&oauth_error=issuer_mismatch",
      });
      const emptyIss = createMockReqRes({
        method: "GET",
        query: { state: "state-1", code: "code-1", iss: "" },
        cookies,
      });
      await callbackHandler(emptyIss.req, emptyIss.res);
      expect(mockCompleteCallback).toHaveBeenCalledWith(
        expect.objectContaining({ issParam: "" }),
      );
    });

    it("rate-limits even cookie-less callback requests and rejects non-GET/unauthenticated", async () => {
      const postCase = createMockReqRes({ method: "POST" });
      await callbackHandler(postCase.req, postCase.res);
      expect(postCase.getStatus()).toBe(405);

      mockGetServerAuthSession.mockResolvedValueOnce(null);
      const unauth = createMockReqRes({ method: "GET" });
      await callbackHandler(unauth.req, unauth.res);
      expect(unauth.getStatus()).toBe(401);

      mockRejectIfRateLimited.mockImplementationOnce(async (res) => {
        res.status(429).json({ error: "Rate limited" });
        return true;
      });
      const cookieless = createMockReqRes({
        method: "GET",
        query: { state: "unknown", code: "c1" },
      });
      await callbackHandler(cookieless.req, cookieless.res);
      expect(cookieless.getStatus()).toBe(429);
      expect(mockRejectIfRateLimited).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({ id: "user:user-1" }),
      );
    });
  });

  describe("GET /api/ai-gateway/mcp/oauth/client-metadata.json", () => {
    it("enforces method (405), feature flag (404), and returns cacheable CIMD JSON (200)", async () => {
      const postCase = createMockReqRes({ method: "POST" });
      await clientMetadataHandler(postCase.req, postCase.res);
      expect(postCase.getStatus()).toBe(405);

      mockIsGatewayMcpEnabled.mockReturnValueOnce(false);
      const disabled = createMockReqRes({ method: "GET" });
      await clientMetadataHandler(disabled.req, disabled.res);
      expect(disabled.getStatus()).toBe(404);

      const ok = createMockReqRes({ method: "GET" });
      await clientMetadataHandler(ok.req, ok.res);
      expect(ok.getStatus()).toBe(200);
      expect(ok.getHeader("cache-control")).toContain("max-age=3600");
      expect(ok.getJson()).toMatchObject({
        client_id:
          "https://cloud.langfuse.com/api/ai-gateway/mcp/oauth/client-metadata.json",
        token_endpoint_auth_method: "none",
      });
    });
  });
});
