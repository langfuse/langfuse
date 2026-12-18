import { createHash } from "node:crypto";

import { ForbiddenError, InvalidRequestError } from "@langfuse/shared";
import { encrypt } from "@langfuse/shared/encryption";
import type { PrismaClient } from "@langfuse/shared/src/db";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { mockFetch, mockRedisStore, mockRedis, mockProductBaseUrl } = vi.hoisted(
  () => {
    const store = new Map<string, string>();
    const redis = {
      get: vi.fn(async (key: string) => store.get(key) ?? null),
      set: vi.fn(async (key: string, val: string, ...args: unknown[]) => {
        if (args.includes("NX") && store.has(key)) return null;
        store.set(key, val);
        return "OK";
      }),
      del: vi.fn(async (key: string) => (store.delete(key) ? 1 : 0)),
      eval: vi.fn(async (_s: string, _n: number, key: string, arg?: string) => {
        if (store.get(key) !== arg) return 0;
        store.delete(key);
        return 1;
      }),
    };
    return {
      mockFetch: vi.fn(),
      mockRedisStore: store,
      mockRedis: redis,
      mockProductBaseUrl: { current: "https://cloud.langfuse.com/" },
    };
  },
);

vi.mock("@langfuse/shared/src/server", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  createSecureLlmFetch: () => mockFetch,
  validateLlmConnectionBaseURL: vi.fn(async () => {}),
  redis: mockRedis,
}));
vi.mock("@/src/features/audit-logs/auditLog", () => ({
  auditLog: vi.fn(async () => {}),
}));
vi.mock("@/src/features/ai-gateway/server/resolve/gatewayResolveCache", () => ({
  invalidateGatewayMcpServerCache: vi.fn(async () => {}),
  invalidateGatewayMcpUserCredentialCache: vi.fn(async () => {}),
}));
vi.mock(
  "@/src/features/ai-gateway/server/mcp/servers/gatewayMcpToolsCache",
  () => ({ invalidateGatewayMcpToolsCache: vi.fn(async () => {}) }),
);
vi.mock("@/src/utils/base-url", () => ({
  getProductBaseUrl: () => new URL(mockProductBaseUrl.current),
}));
vi.mock("@/src/features/ai-gateway/server/gatewayAccess", () => ({
  requireGatewayMcpInvoke: vi.fn(),
}));

import { getGatewayMcpOAuthErrorMessage } from "@/src/features/ai-gateway/constants/gatewayMcpOAuthErrors";
import { GatewayMcpOAuthScopesSchema } from "@/src/features/ai-gateway/types/gatewayMcpServer";
import {
  createOAuthFetch,
  decryptJson,
  defaultStoredOAuthConfig,
  GatewayMcpOAuthTokenPayloadSchema,
  MAX_OAUTH_RESPONSE_BYTES,
  probeMcpChallenge,
  revokeTokensBestEffort,
  toStoredTokenPayload,
  validateDiscovery,
} from "@/src/features/ai-gateway/server/mcp/oauth/gatewayMcpOAuthProtocol";
import { GatewayMcpOAuthService } from "@/src/features/ai-gateway/server/mcp/oauth/gatewayMcpOAuthService";
import { GatewayMcpCredentialService } from "@/src/features/ai-gateway/server/mcp/servers/gatewayMcpCredentialService";
import type { OrgAuthedContext } from "@/src/server/api/trpc";

const makeSession = (userId: string, actions: string[]) =>
  ({
    user: { id: userId, organizations: [{ id: "org-1" }] },
    policies: [
      [
        {
          id: `p-${userId}`,
          tenantId: "organization/org-1",
          roleId: "role/test",
          effect: "allow",
          actions,
          resources: ["organization/org-1"],
        },
      ],
    ],
    orgId: "org-1",
  }) as unknown as OrgAuthedContext["session"];

const ownerSession = makeSession("user-1", [
  "gateway:manage",
  "gateway:invoke",
  "gateway:read",
]);
const memberSession = makeSession("user-2", ["gateway:invoke", "gateway:read"]);

const jsonResponse = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });

function createFakeOAuthPrisma(serverOverrides: Record<string, unknown> = {}) {
  let server: Record<string, unknown> = {
    id: "srv-1",
    organizationId: "org-1",
    type: "REMOTE",
    name: "linear",
    url: "https://mcp.example.com/mcp",
    authType: "OAUTH_USER",
    authHeaderName: null,
    authHeaderPrefix: null,
    oauthConfig: defaultStoredOAuthConfig("automatic"),
    encryptedCredential: null,
    disabledCapabilities: [],
    instructions: null,
    createdBy: "user-1",
    createdAt: new Date(),
    updatedAt: new Date(),
    ...serverOverrides,
  };
  let userCred: string | null = null;

  const prisma = {
    gatewayMcpServer: {
      findFirst: vi.fn(async () => server),
      update: vi.fn(async ({ data }: { data: Record<string, unknown> }) => {
        if ("userCredentials" in data) userCred = null;
        const { userCredentials: _uc, ...rest } = data;
        server = { ...server, ...rest, updatedAt: new Date() };
        return server;
      }),
    },
    gatewayMcpUserCredential: {
      findUnique: vi.fn(async () =>
        userCred ? { encryptedCredential: userCred } : null,
      ),
      findMany: vi.fn(async () =>
        userCred
          ? [{ id: "uc-1", userId: "user-1", encryptedCredential: userCred }]
          : [],
      ),
      upsert: vi.fn(
        async ({ create }: { create: { encryptedCredential: string } }) => {
          userCred = create.encryptedCredential;
          return { id: "uc-1", server: { updatedAt: server.updatedAt } };
        },
      ),
      updateMany: vi.fn(
        async ({
          where,
          data,
        }: {
          where: {
            encryptedCredential?: string;
            server?: { updatedAt?: Date };
          };
          data: { encryptedCredential: string };
        }) => {
          const matchesCred =
            where.encryptedCredential === undefined ||
            userCred === where.encryptedCredential;
          const matchesServer =
            where.server?.updatedAt === undefined ||
            (server.updatedAt as Date).getTime() ===
              where.server.updatedAt.getTime();
          if (!userCred || !matchesCred || !matchesServer) {
            return { count: 0 };
          }
          userCred = data.encryptedCredential;
          return { count: 1 };
        },
      ),
      deleteMany: vi.fn(
        async (args?: { where?: { encryptedCredential?: string } }) => {
          const expected = args?.where?.encryptedCredential;
          if (!userCred || (expected !== undefined && userCred !== expected)) {
            return { count: 0 };
          }
          userCred = null;
          return { count: 1 };
        },
      ),
    },
    $transaction: vi.fn(async (fn: (tx: PrismaClient) => Promise<unknown>) =>
      fn(prisma),
    ),
  } as unknown as PrismaClient;

  return {
    prisma,
    getServer: () => server,
    getUserCred: () => userCred,
    setUserCred: (val: string | null) => {
      userCred = val;
    },
    bumpServerUpdatedAt: () => {
      server = {
        ...server,
        updatedAt: new Date((server.updatedAt as Date).getTime() + 5_000),
      };
    },
  };
}

function mockStandardDiscovery(asOverrides: Record<string, unknown> = {}) {
  const issuer = String(asOverrides.issuer ?? "https://auth.example.com");
  mockFetch
    .mockResolvedValueOnce(
      new Response(null, {
        status: 401,
        headers: {
          "www-authenticate":
            'Bearer resource_metadata="https://mcp.example.com/.well-known/oauth-protected-resource", scope="read"',
        },
      }),
    )
    .mockResolvedValueOnce(
      jsonResponse({
        resource: "https://mcp.example.com/mcp",
        authorization_servers: [issuer],
      }),
    )
    .mockResolvedValueOnce(
      jsonResponse({
        issuer,
        authorization_endpoint: `${issuer}/authorize`,
        token_endpoint: `${issuer}/token`,
        response_types_supported: ["code"],
        code_challenge_methods_supported: ["S256"],
        authorization_response_iss_parameter_supported: true,
        client_id_metadata_document_supported: true,
        scopes_supported: ["read", "offline_access"],
        ...asOverrides,
      }),
    );
}

describe("GatewayMcpOAuthService", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockFetch.mockReset();
    mockRedisStore.clear();
    mockProductBaseUrl.current = "https://cloud.langfuse.com/";
  });

  it("enforces discovery guards: same-origin resource_metadata, PRM resource match, and PKCE S256", async () => {
    mockFetch.mockResolvedValueOnce(
      new Response(null, {
        status: 401,
        headers: {
          "www-authenticate":
            'Bearer resource_metadata="https://victim.example/.well-known/oauth-protected-resource"',
        },
      }),
    );
    await expect(
      probeMcpChallenge(
        "https://attacker.example/mcp",
        mockFetch,
        "https://attacker.example",
      ),
    ).rejects.toThrow(/origin does not match/i);

    await expect(
      validateDiscovery(
        {
          authorizationServerUrl: "https://auth.example.com",
          resourceMetadata: {
            resource: "https://api.victim.example/mcp",
            authorization_servers: ["https://auth.example.com"],
          },
          authorizationServerMetadata: {
            issuer: "https://auth.example.com",
            authorization_endpoint: "https://auth.example.com/authorize",
            token_endpoint: "https://auth.example.com/token",
            response_types_supported: ["code"],
            code_challenge_methods_supported: ["S256"],
          },
        },
        "https://attacker.example/mcp",
      ),
    ).rejects.toThrow(/resource origin does not match/i);

    await expect(
      validateDiscovery(
        {
          authorizationServerUrl: "https://auth.example.com",
          resourceMetadata: {
            resource: "https://mcp.example.com/mcp",
            authorization_servers: ["https://auth.example.com"],
          },
          authorizationServerMetadata: {
            issuer: "https://auth.example.com",
            authorization_endpoint: "https://auth.example.com/authorize",
            token_endpoint: "https://auth.example.com/token",
            response_types_supported: ["code"],
          },
        },
        "https://mcp.example.com/mcp",
      ),
    ).rejects.toThrow(/PKCE S256/i);
  });

  it("verifies CIMD, PKCE S256, RFC 9207 iss, single-use state, and browser/user binding", async () => {
    const fake = createFakeOAuthPrisma();
    const service = new GatewayMcpOAuthService(fake.prisma);
    mockStandardDiscovery();

    const started = await service.startAuthorization({
      organizationId: "org-1",
      serverId: "srv-1",
      session: ownerSession,
    });
    const authUrl = new URL(started.authorizationUrl);
    expect(authUrl.searchParams.get("client_id")).toBe(
      "https://cloud.langfuse.com/api/ai-gateway/mcp/oauth/client-metadata.json",
    );
    const state = authUrl.searchParams.get("state")!;
    const expectedChallenge = authUrl.searchParams.get("code_challenge")!;

    // Foreign nonce or userId must fail WITHOUT consuming the victim's Redis state.
    const stateKey = `ai-gateway:mcp-oauth:state:${state}`;
    await expect(
      service.completeCallback({
        stateParam: state,
        codeParam: "code-1",
        errorParam: null,
        issParam: "https://auth.example.com",
        browserNonce: "wrong-nonce",
        session: ownerSession,
      }),
    ).rejects.toThrow(InvalidRequestError);
    await expect(
      service.completeCallback({
        stateParam: state,
        codeParam: "code-1",
        errorParam: null,
        issParam: "https://auth.example.com",
        browserNonce: started.browserNonce,
        session: memberSession,
      }),
    ).rejects.toThrow(InvalidRequestError);
    expect(mockRedisStore.has(stateKey)).toBe(true);

    // Valid callback verifies PKCE S256 verifier and stores encrypted token.
    mockFetch.mockImplementationOnce(async (_url, init) => {
      const form = new URLSearchParams(String(init?.body ?? ""));
      const challenge = createHash("sha256")
        .update(form.get("code_verifier")!, "utf8")
        .digest("base64url");
      expect(challenge).toBe(expectedChallenge);
      return jsonResponse({
        access_token: "at_fresh",
        refresh_token: "rt_fresh",
        token_type: "Bearer",
        expires_in: 3600,
      });
    });
    const ok = await service.completeCallback({
      stateParam: state,
      codeParam: "code-1",
      errorParam: null,
      issParam: "https://auth.example.com",
      browserNonce: started.browserNonce,
      session: ownerSession,
    });
    expect(ok.redirectPath).toContain("oauth_status=connected");
    expect(
      decryptJson(fake.getUserCred(), GatewayMcpOAuthTokenPayloadSchema)
        ?.accessToken,
    ).toBe("at_fresh");

    // Replayed state is rejected; mismatched RFC 9207 iss does not call token endpoint.
    await expect(
      service.completeCallback({
        stateParam: state,
        codeParam: "code-1",
        errorParam: null,
        issParam: "https://auth.example.com",
        browserNonce: started.browserNonce,
        session: ownerSession,
      }),
    ).rejects.toThrow(InvalidRequestError);

    mockStandardDiscovery();
    const second = await service.startAuthorization({
      organizationId: "org-1",
      serverId: "srv-1",
      session: ownerSession,
    });
    const fetchCalls = mockFetch.mock.calls.length;
    const mismatch = await service.completeCallback({
      stateParam: second.state,
      codeParam: "code-evil",
      errorParam: null,
      issParam: "https://evil-as.example.com",
      browserNonce: second.browserNonce,
      session: ownerSession,
    });
    expect(mismatch.redirectPath).toContain("oauth_error=issuer_mismatch");
    expect(mockFetch).toHaveBeenCalledTimes(fetchCalls);
  });

  it("enforces issuer/resource binding on refresh, preserves grant on invalid_client, and deletes on invalid_grant", async () => {
    const expiredToken = encrypt(
      JSON.stringify({
        v: 1,
        kind: "oauth_token",
        accessToken: "at_expired",
        refreshToken: "rt_keep_me",
        tokenType: "Bearer",
        expiresAt: Date.now() - 10_000,
        scope: "read",
        issuer: "https://as.example.com",
        resource: "https://mcp.example.com/mcp",
      }),
    );
    const oauthConfig = {
      ...defaultStoredOAuthConfig("automatic"),
      clientId: "cid-1",
      issuer: "https://as.example.com",
      tokenEndpoint: "https://as.example.com/token",
      tokenEndpointAuthMethod: "none" as const,
      resource: "https://mcp.example.com/mcp",
    };
    const fake = createFakeOAuthPrisma({ oauthConfig });
    fake.setUserCred(expiredToken);
    const service = new GatewayMcpOAuthService(fake.prisma);

    // Fails closed on null issuer, mismatched issuer, or mismatched server URL origin.
    for (const server of [
      {
        id: "srv-1",
        url: "https://mcp.example.com/mcp",
        oauthConfig: defaultStoredOAuthConfig("automatic"),
      },
      {
        id: "srv-1",
        url: "https://mcp.example.com/mcp",
        oauthConfig: { ...oauthConfig, issuer: "https://other-as.example.com" },
      },
      {
        id: "srv-1",
        url: "https://mcp-other.example.com/mcp",
        oauthConfig,
      },
    ]) {
      expect(
        await service.resolveAccessToken({
          organizationId: "org-1",
          server,
          userId: "user-1",
          userEncryptedCredential: expiredToken,
          isResolvePath: true,
        }),
      ).toEqual({ status: "missing" });
    }
    expect(mockFetch).not.toHaveBeenCalled();

    // Refresh without rotated refresh_token preserves rt_keep_me.
    mockFetch.mockResolvedValueOnce(
      jsonResponse({
        access_token: "at_refreshed",
        token_type: "Bearer",
        expires_in: 3600,
      }),
    );
    expect(
      await service.resolveAccessToken({
        organizationId: "org-1",
        server: {
          id: "srv-1",
          url: "https://mcp.example.com/mcp",
          oauthConfig,
        },
        userId: "user-1",
        userEncryptedCredential: expiredToken,
        isResolvePath: true,
      }),
    ).toEqual({ status: "ready", accessToken: "at_refreshed" });
    expect(
      decryptJson(fake.getUserCred(), GatewayMcpOAuthTokenPayloadSchema)
        ?.refreshToken,
    ).toBe("rt_keep_me");

    // invalid_client preserves grant; invalid_grant deletes it.
    fake.setUserCred(expiredToken);
    mockFetch.mockResolvedValueOnce(
      jsonResponse({ error: "invalid_client" }, 401),
    );
    expect(
      await service.resolveAccessToken({
        organizationId: "org-1",
        server: {
          id: "srv-1",
          url: "https://mcp.example.com/mcp",
          oauthConfig,
        },
        userId: "user-1",
        userEncryptedCredential: expiredToken,
        isResolvePath: true,
      }),
    ).toEqual({ status: "missing" });
    expect(fake.getUserCred()).not.toBeNull();

    mockFetch.mockResolvedValueOnce(
      jsonResponse({ error: "invalid_grant" }, 400),
    );
    expect(
      await service.resolveAccessToken({
        organizationId: "org-1",
        server: {
          id: "srv-1",
          url: "https://mcp.example.com/mcp",
          oauthConfig,
        },
        userId: "user-1",
        userEncryptedCredential: expiredToken,
        isResolvePath: true,
      }),
    ).toEqual({ status: "missing" });
    expect(fake.getUserCred()).toBeNull();
  });

  it("enforces admin-only rebind, secret clearing, dual RFC 7009 revocation, expires_in=0, envelope isolation, and response size cap", async () => {
    const fake = createFakeOAuthPrisma({
      oauthConfig: {
        ...defaultStoredOAuthConfig("automatic"),
        resolvedRegistrationType: "dcr",
        clientId: "dcr-as1",
        hasClientSecret: true,
        issuer: "https://as1.example.com",
        tokenEndpoint: "https://as1.example.com/token",
        tokenEndpointAuthMethod: "client_secret_basic",
      },
      encryptedCredential: encrypt("as1-secret"),
    });
    const service = new GatewayMcpOAuthService(fake.prisma);

    // Non-admin MEMBER cannot trigger org-wide rebind; OWNER can and clears old secret.
    mockStandardDiscovery({
      issuer: "https://as2.example.com",
      client_id_metadata_document_supported: true,
    });
    await expect(
      service.startAuthorization({
        organizationId: "org-1",
        serverId: "srv-1",
        session: memberSession,
      }),
    ).rejects.toThrow(ForbiddenError);
    expect(fake.getServer().encryptedCredential).not.toBeNull();

    mockStandardDiscovery({
      issuer: "https://as2.example.com",
      client_id_metadata_document_supported: true,
    });
    await service.startAuthorization({
      organizationId: "org-1",
      serverId: "srv-1",
      session: ownerSession,
    });
    expect(fake.getServer().encryptedCredential).toBeNull();

    // expires_in: 0 is immediately expired; non-ASCII access tokens and invalid RFC 6749 scopes are rejected; RFC 7009 revokes both refresh and access tokens using revocationEndpointAuthMethod.
    const zeroExpiry = toStoredTokenPayload(
      { access_token: "at_zero", token_type: "Bearer", expires_in: 0 },
      "https://as.example.com",
      "https://mcp.example.com/mcp",
    );
    expect(zeroExpiry.expiresAt).toBeLessThanOrEqual(Date.now());
    expect(() =>
      toStoredTokenPayload(
        { access_token: "at_ünicode", token_type: "Bearer" },
        "https://as.example.com",
        "https://mcp.example.com/mcp",
      ),
    ).toThrow(InvalidRequestError);
    expect(
      GatewayMcpOAuthScopesSchema.safeParse("read write:mcp").success,
    ).toBe(true);
    expect(GatewayMcpOAuthScopesSchema.safeParse('read "bad"').success).toBe(
      false,
    );
    expect(GatewayMcpOAuthScopesSchema.safeParse("read\\write").success).toBe(
      false,
    );

    const hints: string[] = [];
    const authHeaders: Array<string | undefined> = [];
    mockFetch.mockImplementation(async (_url, init) => {
      hints.push(
        new URLSearchParams(String(init?.body ?? "")).get("token_type_hint") ??
          "",
      );
      authHeaders.push(
        (init?.headers as Record<string, string> | undefined)?.authorization,
      );
      return new Response("", { status: 200 });
    });
    await revokeTokensBestEffort(
      {
        ...defaultStoredOAuthConfig("static"),
        clientId: "cid-1",
        revocationEndpoint: "https://as.example.com/revoke",
        tokenEndpointAuthMethod: "client_secret_post",
        revocationEndpointAuthMethod: "client_secret_basic",
      },
      "sec-1",
      [
        {
          v: 1,
          kind: "oauth_token",
          accessToken: "at_live",
          refreshToken: "rt_live",
          tokenType: "Bearer",
          expiresAt: Date.now() + 60_000,
          scope: "read",
          issuer: "https://as.example.com",
          resource: "https://mcp.example.com/mcp",
        },
      ],
    );
    expect(hints).toEqual(["refresh_token", "access_token"]);
    expect(authHeaders[0]).toMatch(/^Basic /);

    // API key decryptHeader refuses OAuth token envelopes; fetch rejects >512 KiB bodies; basePath is preserved.
    const oauthEnvelope = encrypt(
      JSON.stringify({
        v: 1,
        kind: "oauth_token",
        accessToken: "at_1",
        refreshToken: "rt_1",
        tokenType: "Bearer",
        expiresAt: Date.now() + 60_000,
        scope: "read",
        issuer: "https://as.example.com",
        resource: "https://mcp.example.com/mcp",
      }),
    );
    expect(
      new GatewayMcpCredentialService({} as PrismaClient).decryptHeader({
        encryptedCredential: oauthEnvelope,
        headerName: "Authorization",
        headerPrefix: "Bearer",
      }),
    ).toBeNull();

    mockFetch.mockResolvedValueOnce(
      new Response("x".repeat(MAX_OAUTH_RESPONSE_BYTES + 1), { status: 200 }),
    );
    const bounded = await createOAuthFetch(5_000)(
      "https://as.example.com/meta",
    );
    await expect(bounded.text()).rejects.toThrow(/maximum allowed size/i);

    mockProductBaseUrl.current = "https://selfhosted.example.com/langfuse/";
    expect(GatewayMcpOAuthService.getCallbackUrl()).toBe(
      "https://selfhosted.example.com/langfuse/api/ai-gateway/mcp/oauth/callback",
    );
    expect(typeof getGatewayMcpOAuthErrorMessage("__proto__")).toBe("string");
  });

  it("mints and caches M2M client_credentials tokens from required tokenUrl and distinguishes missing vs failed mints", async () => {
    const encryptedSecret = encrypt("m2m-secret-123");
    const m2mConfig = {
      ...defaultStoredOAuthConfig("static"),
      resolvedRegistrationType: "static" as const,
      clientId: "m2m-client-1",
      hasClientSecret: true,
      tokenUrlOverride: "https://custom-idp.example.com/oauth/token",
      tokenEndpoint: "https://custom-idp.example.com/oauth/token",
      scopes: "mcp:read",
    };
    const fake = createFakeOAuthPrisma({
      authType: "OAUTH_CLIENT_CREDENTIALS",
      oauthConfig: m2mConfig,
      encryptedCredential: encryptedSecret,
    });
    const service = new GatewayMcpOAuthService(fake.prisma);

    expect(
      await service.resolveClientCredentialsBearerHeader({
        organizationId: "org-1",
        server: {
          id: "srv-1",
          url: "https://mcp.example.com/mcp",
          oauthConfig: {
            ...m2mConfig,
            tokenUrlOverride: null,
            tokenEndpoint: null,
          },
          encryptedCredential: encryptedSecret,
          updatedAt: 1000,
        },
        isResolvePath: true,
      }),
    ).toEqual({ status: "missing" });

    mockFetch.mockImplementationOnce(async (url, init) => {
      expect(String(url)).toBe("https://custom-idp.example.com/oauth/token");
      const form = new URLSearchParams(String(init?.body ?? ""));
      expect(form.get("grant_type")).toBe("client_credentials");
      expect(form.get("scope")).toBe("mcp:read");
      return jsonResponse({
        access_token: "at_m2m",
        token_type: "Bearer",
        expires_in: 30,
      });
    });
    const server = {
      id: "srv-1",
      url: "https://mcp.example.com/mcp",
      oauthConfig: m2mConfig,
      encryptedCredential: encryptedSecret,
      updatedAt: 2000,
    };
    const minted = await service.resolveClientCredentialsBearerHeader({
      organizationId: "org-1",
      server,
      isResolvePath: false,
    });
    expect(minted).toEqual({
      status: "ready",
      header: { name: "Authorization", value: "Bearer at_m2m" },
    });
    const callsAfterMint = mockFetch.mock.calls.length;
    expect(
      await service.resolveClientCredentialsBearerHeader({
        organizationId: "org-1",
        server,
        isResolvePath: true,
      }),
    ).toEqual(minted);
    expect(mockFetch).toHaveBeenCalledTimes(callsAfterMint);

    // Genuine invalid_client fails both Basic and POST attempts and negative-caches on /resolve.
    mockFetch
      .mockResolvedValueOnce(jsonResponse({ error: "invalid_client" }, 401))
      .mockResolvedValueOnce(jsonResponse({ error: "invalid_client" }, 401));
    const failedServer = { ...server, updatedAt: 3000 };
    expect(
      (
        await service.resolveClientCredentialsBearerHeader({
          organizationId: "org-1",
          server: failedServer,
          isResolvePath: true,
        })
      ).status,
    ).toBe("error");
    const callsAfterFail = mockFetch.mock.calls.length;
    expect(
      (
        await service.resolveClientCredentialsBearerHeader({
          organizationId: "org-1",
          server: failedServer,
          isResolvePath: true,
        })
      ).status,
    ).toBe("error");
    expect(mockFetch).toHaveBeenCalledTimes(callsAfterFail);

    // Retries with client_secret_post on invalid_client and omits resource on invalid_request (e.g. Entra v2),
    // caps long Redis cache TTL at 3600s, and allows forceRefresh to bypass cache.
    mockFetch
      .mockResolvedValueOnce(jsonResponse({ error: "invalid_client" }, 401))
      .mockResolvedValueOnce(jsonResponse({ error: "invalid_request" }, 400))
      .mockImplementationOnce(async (_url, init) => {
        const form = new URLSearchParams(String(init?.body ?? ""));
        expect(form.get("client_id")).toBe("m2m-client-1");
        expect(form.get("client_secret")).toBe("m2m-secret-123");
        expect(form.has("resource")).toBe(false);
        return jsonResponse({
          access_token: "at_post_fallback",
          token_type: "Bearer",
          expires_in: 86_400,
        });
      });
    const fallbackServer = { ...server, updatedAt: 4000 };
    expect(
      await service.resolveClientCredentialsBearerHeader({
        organizationId: "org-1",
        server: fallbackServer,
        isResolvePath: false,
      }),
    ).toEqual({
      status: "ready",
      header: { name: "Authorization", value: "Bearer at_post_fallback" },
    });
    const cacheSetCall = mockRedis.set.mock.calls.find(
      (args) =>
        args[0] === "ai-gateway:mcp-oauth:m2m-token:org-1:srv-1:4000" &&
        args[2] === "EX",
    );
    expect(cacheSetCall?.[3]).toBe(3600);
    const cachedLongToken = decryptJson(
      String(cacheSetCall?.[1] ?? ""),
      GatewayMcpOAuthTokenPayloadSchema,
    );
    expect(cachedLongToken?.refreshAt).toBeLessThanOrEqual(
      Date.now() + 3600 * 1000 - 55_000,
    );

    mockFetch.mockResolvedValueOnce(
      jsonResponse({
        access_token: "at_forced",
        token_type: "Bearer",
        expires_in: 60,
      }),
    );
    expect(
      await service.resolveClientCredentialsBearerHeader({
        organizationId: "org-1",
        server: fallbackServer,
        isResolvePath: false,
        forceRefresh: true,
      }),
    ).toEqual({
      status: "ready",
      header: { name: "Authorization", value: "Bearer at_forced" },
    });

    // If a forced refresh hits a transient upstream failure, fall back to the unexpired cached token.
    mockFetch.mockResolvedValueOnce(new Response("down", { status: 503 }));
    expect(
      await service.resolveClientCredentialsBearerHeader({
        organizationId: "org-1",
        server: fallbackServer,
        isResolvePath: false,
        forceRefresh: true,
      }),
    ).toEqual({
      status: "ready",
      header: { name: "Authorization", value: "Bearer at_forced" },
    });

    // expires_in <= 0 fails closed and writes the negative-cache sentinel.
    mockFetch.mockResolvedValueOnce(
      jsonResponse({
        access_token: "at_expired",
        token_type: "Bearer",
        expires_in: 0,
      }),
    );
    const expiredServer = { ...server, updatedAt: 5000 };
    expect(
      (
        await service.resolveClientCredentialsBearerHeader({
          organizationId: "org-1",
          server: expiredServer,
          isResolvePath: true,
        })
      ).status,
    ).toBe("error");
    const callsAfterExpired = mockFetch.mock.calls.length;
    expect(
      (
        await service.resolveClientCredentialsBearerHeader({
          organizationId: "org-1",
          server: expiredServer,
          isResolvePath: true,
        })
      ).status,
    ).toBe("error");
    expect(mockFetch).toHaveBeenCalledTimes(callsAfterExpired);
  });

  it("does not resurrect a user credential deleted while an OAuth refresh is in flight", async () => {
    const oauthConfig = {
      ...defaultStoredOAuthConfig("automatic"),
      issuer: "https://auth.example.com",
      authorizationEndpoint: "https://auth.example.com/authorize",
      tokenEndpoint: "https://auth.example.com/token",
      tokenEndpointAuthMethod: "none" as const,
      revocationEndpoint: "https://auth.example.com/revoke",
      revocationEndpointAuthMethod: "none" as const,
      clientId: "cid-1",
      resource: "https://mcp.example.com/mcp",
    };
    const fake = createFakeOAuthPrisma({ oauthConfig });
    const expiredPayload = encrypt(
      JSON.stringify({
        v: 1,
        kind: "oauth_token",
        accessToken: "at_old",
        refreshToken: "rt_old",
        tokenType: "Bearer",
        expiresAt: Date.now() - 60_000,
        scope: "read",
        issuer: "https://auth.example.com",
        resource: "https://mcp.example.com/mcp",
      }),
    );
    fake.setUserCred(expiredPayload);

    mockFetch.mockImplementationOnce(async () => {
      // Simulate admin revocation or user disconnect while the upstream refresh is in flight.
      fake.setUserCred(null);
      return jsonResponse({
        access_token: "at_resurrected",
        refresh_token: "rt_resurrected",
        token_type: "Bearer",
        expires_in: 3600,
      });
    });
    // Best-effort revocation calls for the newly minted refresh/access tokens.
    mockFetch.mockResolvedValue(new Response(null, { status: 200 }));

    const service = new GatewayMcpOAuthService(fake.prisma);
    const result = await service.resolveBearerHeader({
      organizationId: "org-1",
      userId: "user-1",
      server: {
        id: "srv-1",
        url: "https://mcp.example.com/mcp",
        oauthConfig,
      },
      userEncryptedCredential: expiredPayload,
      isResolvePath: true,
    });

    expect(result).toBeNull();
    expect(fake.getUserCred()).toBeNull();
    expect(mockFetch).toHaveBeenCalledWith(
      "https://auth.example.com/token",
      expect.anything(),
    );
    await vi.waitFor(() => {
      expect(mockFetch).toHaveBeenCalledWith(
        "https://auth.example.com/revoke",
        expect.anything(),
      );
    });
  });

  it("persists refreshed credentials across unrelated server edits and does not revoke unrotated refresh tokens on CAS race", async () => {
    const oauthConfig = {
      ...defaultStoredOAuthConfig("automatic"),
      issuer: "https://auth.example.com",
      authorizationEndpoint: "https://auth.example.com/authorize",
      tokenEndpoint: "https://auth.example.com/token",
      tokenEndpointAuthMethod: "none" as const,
      revocationEndpoint: "https://auth.example.com/revoke",
      revocationEndpointAuthMethod: "none" as const,
      clientId: "cid-1",
      resource: "https://mcp.example.com/mcp",
    };

    // Case 1: unrelated server edit bumps updatedAt while refresh is in flight.
    const fake1 = createFakeOAuthPrisma({ oauthConfig });
    const expired1 = encrypt(
      JSON.stringify({
        v: 1,
        kind: "oauth_token",
        accessToken: "at_old",
        refreshToken: "rt_shared",
        tokenType: "Bearer",
        expiresAt: Date.now() - 60_000,
        scope: "read",
        issuer: "https://auth.example.com",
        resource: "https://mcp.example.com/mcp",
      }),
    );
    fake1.setUserCred(expired1);
    mockFetch.mockImplementationOnce(async () => {
      fake1.bumpServerUpdatedAt();
      return jsonResponse({
        access_token: "at_new",
        token_type: "Bearer",
        expires_in: 3600,
      });
    });

    const svc1 = new GatewayMcpOAuthService(fake1.prisma);
    const res1 = await svc1.resolveBearerHeader({
      organizationId: "org-1",
      userId: "user-1",
      server: { id: "srv-1", url: "https://mcp.example.com/mcp", oauthConfig },
      userEncryptedCredential: expired1,
      isResolvePath: true,
    });
    expect(res1).toEqual({ name: "Authorization", value: "Bearer at_new" });
    expect(mockFetch).not.toHaveBeenCalledWith(
      "https://auth.example.com/revoke",
      expect.anything(),
    );

    // Case 2: concurrent refresh replaces the row while provider omits refresh_token;
    // the losing refresh must NOT revoke the shared unrotated refresh token and
    // returns the winning credential instead of "missing".
    mockFetch.mockReset();
    const fake2 = createFakeOAuthPrisma({ oauthConfig });
    fake2.setUserCred(expired1);
    const winningCred = encrypt(
      JSON.stringify({
        v: 1,
        kind: "oauth_token",
        accessToken: "at_winner",
        refreshToken: "rt_shared",
        tokenType: "Bearer",
        expiresAt: Date.now() + 3_600_000,
        scope: "read",
        issuer: "https://auth.example.com",
        resource: "https://mcp.example.com/mcp",
      }),
    );
    mockFetch.mockImplementationOnce(async () => {
      fake2.setUserCred(winningCred);
      return jsonResponse({
        access_token: "at_loser",
        token_type: "Bearer",
        expires_in: 3600,
      });
    });
    mockFetch.mockResolvedValue(new Response(null, { status: 200 }));

    const svc2 = new GatewayMcpOAuthService(fake2.prisma);
    const res2 = await svc2.resolveBearerHeader({
      organizationId: "org-1",
      userId: "user-1",
      server: { id: "srv-1", url: "https://mcp.example.com/mcp", oauthConfig },
      userEncryptedCredential: expired1,
      isResolvePath: true,
    });
    expect(res2).toEqual({ name: "Authorization", value: "Bearer at_winner" });
    await vi.waitFor(() => {
      expect(mockFetch).toHaveBeenCalledWith(
        "https://auth.example.com/revoke",
        expect.anything(),
      );
    });
    const revokeCalls = mockFetch.mock.calls.filter(
      ([url]) => url === "https://auth.example.com/revoke",
    );
    for (const [, init] of revokeCalls) {
      expect(String((init as RequestInit)?.body ?? "")).not.toContain(
        "rt_shared",
      );
    }

    // Case 3: invalid_grant must not delete a credential saved by a concurrent reconnect.
    mockFetch.mockReset();
    const fake3 = createFakeOAuthPrisma({ oauthConfig });
    fake3.setUserCred(expired1);
    mockFetch.mockImplementationOnce(async () => {
      fake3.setUserCred(winningCred);
      return jsonResponse({ error: "invalid_grant" }, 400);
    });

    const svc3 = new GatewayMcpOAuthService(fake3.prisma);
    const res3 = await svc3.resolveBearerHeader({
      organizationId: "org-1",
      userId: "user-1",
      server: { id: "srv-1", url: "https://mcp.example.com/mcp", oauthConfig },
      userEncryptedCredential: expired1,
      isResolvePath: true,
    });
    expect(res3).toEqual({ name: "Authorization", value: "Bearer at_winner" });
    expect(fake3.getUserCred()).toBe(winningCred);
  });
});
