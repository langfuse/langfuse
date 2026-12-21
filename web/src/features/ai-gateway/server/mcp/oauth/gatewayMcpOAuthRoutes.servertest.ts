import { ForbiddenError, Role } from "@langfuse/shared";
import type { NextApiRequest, NextApiResponse } from "next";
import { beforeEach, describe, expect, it, vi } from "vitest";

const {
  mockGetSession,
  mockIsGatewayDeployed,
  mockRequireInvoke,
  mockRateLimit,
  mockStartAuth,
  mockCompleteCallback,
} = vi.hoisted(() => ({
  mockGetSession: vi.fn(),
  mockIsGatewayDeployed: vi.fn(() => true),
  mockRequireInvoke: vi.fn(),
  mockRateLimit: vi.fn<
    (res: NextApiResponse, scope: unknown) => Promise<boolean>
  >(async () => false),
  mockStartAuth: vi.fn(),
  mockCompleteCallback: vi.fn(),
}));

vi.mock("@/src/server/auth", () => ({ getServerAuthSession: mockGetSession }));
vi.mock("@/src/features/ai-gateway/server/availability", () => ({
  isGatewayDeployedOnInstance: mockIsGatewayDeployed,
}));
vi.mock("@/src/features/ai-gateway/server/gatewayAccess", () => ({
  requireGatewayInvoke: mockRequireInvoke,
}));
vi.mock("@/src/features/ai-gateway/server/resolve/gatewayRateLimit", () => ({
  rejectIfGatewayMcpOAuthRateLimited: mockRateLimit,
}));
vi.mock("@/src/utils/base-url", () => ({
  getProductBaseUrl: () => new URL("https://cloud.langfuse.com"),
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
        override startAuthorization = mockStartAuth;
        override completeCallback = mockCompleteCallback;
      },
    };
  },
);

import {
  getFlowCookieName,
  serializeFlowCookie,
} from "@/src/features/ai-gateway/server/mcp/oauth/gatewayMcpOAuthProtocol";
import { createSession } from "@/src/__tests__/fixtures/session-factory";
import authorizeHandler from "@/src/pages/api/ai-gateway/mcp/oauth/authorize";
import callbackHandler from "@/src/pages/api/ai-gateway/mcp/oauth/callback";
import clientMetadataHandler from "@/src/pages/api/ai-gateway/mcp/oauth/client-metadata.json";

function mockReqRes(opts: {
  method?: string;
  headers?: Record<string, string>;
  query?: Record<string, string | string[]>;
  body?: unknown;
  cookies?: Record<string, string>;
}) {
  const headers = new Map<string, string>();
  let status = 200;
  let json: unknown;
  let redirect: string | null = null;
  const res = {
    setHeader: vi.fn((k: string, v: string) => {
      headers.set(k.toLowerCase(), v);
      return res;
    }),
    status: vi.fn((c: number) => {
      status = c;
      return res;
    }),
    json: vi.fn((b: unknown) => {
      json = b;
      return res;
    }),
    send: vi.fn((b: unknown) => {
      json = typeof b === "string" ? JSON.parse(b) : b;
      return res;
    }),
    end: vi.fn(() => res),
    redirect: vi.fn((c: number, loc: string) => {
      status = c;
      redirect = loc;
      return res;
    }),
  } as unknown as NextApiResponse;
  return {
    req: {
      method: opts.method ?? "GET",
      headers: opts.headers ?? {},
      query: opts.query ?? {},
      body: opts.body,
      cookies: opts.cookies ?? {},
    } as unknown as NextApiRequest,
    res,
    status: () => status,
    json: () => json,
    redirect: () => redirect,
    header: (k: string) => headers.get(k.toLowerCase()),
  };
}

const sameOriginHeaders = {
  "content-type": "application/json",
  origin: "https://cloud.langfuse.com",
  "sec-fetch-site": "same-origin",
};

describe("MCP OAuth HTTP routes", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockIsGatewayDeployed.mockReturnValue(true);
    mockGetSession.mockResolvedValue(
      createSession({
        organizations: [{ id: "org-1", plan: "cloud:pro", role: Role.MEMBER }],
      }),
    );
    mockRateLimit.mockResolvedValue(false);
  });

  it("authorize enforces POST, same-origin JSON CSRF, auth/RBAC/rate-limit, and sets __Secure- cookie", async () => {
    const getCase = mockReqRes({ method: "GET" });
    await authorizeHandler(getCase.req, getCase.res);
    expect(getCase.status()).toBe(405);

    const crossOrigin = mockReqRes({
      method: "POST",
      headers: { ...sameOriginHeaders, origin: "https://evil.example" },
      body: { orgId: "org-1", serverId: "srv-1" },
    });
    await authorizeHandler(crossOrigin.req, crossOrigin.res);
    expect(crossOrigin.status()).toBe(403);

    mockGetSession.mockResolvedValueOnce(null);
    const unauth = mockReqRes({
      method: "POST",
      headers: sameOriginHeaders,
      body: { orgId: "org-1", serverId: "srv-1" },
    });
    await authorizeHandler(unauth.req, unauth.res);
    expect(unauth.status()).toBe(401);

    mockRequireInvoke.mockImplementationOnce(() => {
      throw new ForbiddenError("VIEWER cannot invoke");
    });
    const forbidden = mockReqRes({
      method: "POST",
      headers: sameOriginHeaders,
      body: { orgId: "org-1", serverId: "srv-1" },
    });
    await authorizeHandler(forbidden.req, forbidden.res);
    expect(forbidden.status()).toBe(403);

    mockStartAuth.mockResolvedValueOnce({
      authorizationUrl: "https://auth.example.com/authorize?state=s1",
      browserNonce: "nonce-1",
      state: "state-1",
    });
    const ok = mockReqRes({
      method: "POST",
      headers: sameOriginHeaders,
      body: { orgId: "org-1", serverId: "srv-1" },
    });
    await authorizeHandler(ok.req, ok.res);
    expect(ok.status()).toBe(200);
    expect(ok.header("set-cookie")).toContain(`${getFlowCookieName()}=`);
    expect(ok.header("set-cookie")).toContain("HttpOnly");
    expect(ok.header("set-cookie")).toContain("SameSite=Lax");

    // Instance admins accessing an org outside session.user.organizations still hit the per-user fallback rate limit.
    mockRateLimit.mockResolvedValueOnce(true);
    const wildcardOrg = mockReqRes({
      method: "POST",
      headers: sameOriginHeaders,
      body: { orgId: "org-other", serverId: "srv-1" },
    });
    await authorizeHandler(wildcardOrg.req, wildcardOrg.res);
    expect(mockRateLimit).toHaveBeenLastCalledWith(
      wildcardOrg.res,
      expect.objectContaining({ id: "user:user-1" }),
    );
  });

  it('callback rejects duplicate iss, forwards empty iss="", and rate-limits cookie-less calls', async () => {
    const cookieVal = decodeURIComponent(
      serializeFlowCookie({
        state: "state-1",
        nonce: "nonce-1",
        orgId: "org-1",
        serverId: "srv-1",
        tab: "connect",
      })
        .split(";")[0]!
        .split("=")
        .slice(1)
        .join("="),
    );
    const cookies = { [getFlowCookieName()]: cookieVal };

    const dupIss = mockReqRes({
      query: { state: "state-1", code: "c1", iss: ["https://a", "https://b"] },
      cookies,
    });
    await callbackHandler(dupIss.req, dupIss.res);
    expect(dupIss.redirect()).toContain("oauth_error=issuer_mismatch");
    expect(mockCompleteCallback).not.toHaveBeenCalled();

    mockCompleteCallback.mockResolvedValueOnce({
      redirectPath:
        "/organization/org-1/ai-gateway/mcp/srv-1?oauth_error=issuer_mismatch",
    });
    const emptyIss = mockReqRes({
      query: { state: "state-1", code: "c1", iss: "" },
      cookies,
    });
    await callbackHandler(emptyIss.req, emptyIss.res);
    expect(mockCompleteCallback).toHaveBeenCalledWith(
      expect.objectContaining({ issParam: "" }),
    );

    mockRateLimit.mockImplementationOnce(async (res) => {
      res.status(429).json({ error: "Rate limited" });
      return true;
    });
    const limited = mockReqRes({ query: { state: "unknown", code: "c1" } });
    await callbackHandler(limited.req, limited.res);
    expect(limited.status()).toBe(429);
  });

  it("client-metadata.json returns 404 when gateway is not deployed and returns CIMD JSON otherwise", async () => {
    mockIsGatewayDeployed.mockReturnValueOnce(false);
    const disabled = mockReqRes({});
    await clientMetadataHandler(disabled.req, disabled.res);
    expect(disabled.status()).toBe(404);

    const ok = mockReqRes({});
    await clientMetadataHandler(ok.req, ok.res);
    expect(ok.status()).toBe(200);
    expect(ok.json()).toMatchObject({
      client_id:
        "https://cloud.langfuse.com/api/ai-gateway/mcp/oauth/client-metadata.json",
    });
  });
});
