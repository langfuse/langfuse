import { createHash } from "node:crypto";

import { InvalidRequestError } from "@langfuse/shared";
import type { PrismaClient } from "@langfuse/shared/src/db";
import { beforeEach, describe, expect, it, vi } from "vitest";

const {
  mockFetch,
  mockRedisStore,
  mockRedis,
  mockValidateLlmUrl,
  mockAuditLog,
  mockInvalidateServerCache,
  mockInvalidateUserCache,
  mockInvalidateToolsCache,
  mockProductBaseUrl,
} = vi.hoisted(() => {
  const store = new Map<string, string>();
  const redis = {
    get: vi.fn(async (key: string) => store.get(key) ?? null),
    set: vi.fn(async (key: string, val: string, ...args: unknown[]) => {
      if (args.includes("NX") && store.has(key)) return null;
      store.set(key, val);
      return "OK";
    }),
    del: vi.fn(async (key: string) => (store.delete(key) ? 1 : 0)),
    eval: vi.fn(
      async (script: string, _numKeys: number, key: string, arg?: string) => {
        if (script.includes("ARGV[1]")) {
          if (store.get(key) === arg) {
            store.delete(key);
            return 1;
          }
          return 0;
        }
        const val = store.get(key) ?? null;
        if (val !== null) store.delete(key);
        return val;
      },
    ),
  };
  return {
    mockFetch: vi.fn(),
    mockRedisStore: store,
    mockRedis: redis,
    mockValidateLlmUrl: vi.fn(async () => {}),
    mockAuditLog: vi.fn(async () => {}),
    mockInvalidateServerCache: vi.fn(async () => {}),
    mockInvalidateUserCache: vi.fn(async () => {}),
    mockInvalidateToolsCache: vi.fn(async () => {}),
    mockProductBaseUrl: { current: "https://cloud.langfuse.com/" },
  };
});

vi.mock("@langfuse/shared/src/server", async (importOriginal) => {
  const original = await importOriginal<Record<string, unknown>>();
  return {
    ...original,
    createSecureLlmFetch: () => mockFetch,
    validateLlmConnectionBaseURL: mockValidateLlmUrl,
    redis: mockRedis,
  };
});

vi.mock("@/src/features/audit-logs/auditLog", () => ({
  auditLog: mockAuditLog,
}));

vi.mock("@/src/features/ai-gateway/server/resolve/gatewayResolveCache", () => ({
  invalidateGatewayMcpServerCache: mockInvalidateServerCache,
  invalidateGatewayMcpUserCredentialCache: mockInvalidateUserCache,
}));

vi.mock(
  "@/src/features/ai-gateway/server/mcp/servers/gatewayMcpToolCatalogService",
  () => ({
    invalidateGatewayMcpToolsCache: mockInvalidateToolsCache,
  }),
);

vi.mock("@/src/utils/base-url", () => ({
  getProductBaseUrl: () => new URL(mockProductBaseUrl.current),
}));

vi.mock("@/src/features/ai-gateway/server/gatewayAccess", () => ({
  requireGatewayMcpAdmin: vi.fn(),
  requireGatewayMcpInvoke: vi.fn(),
}));

import {
  defaultStoredOAuthConfig,
  GatewayMcpOAuthService,
} from "@/src/features/ai-gateway/server/mcp/servers/gatewayMcpOAuthService";
import type { OrgAuthedContext } from "@/src/server/api/trpc";

const testSession = {
  user: { id: "user-1", organizations: [] },
  orgId: "org-1",
} as unknown as OrgAuthedContext["session"];

function jsonResponse(
  body: unknown,
  status = 200,
  headers?: Record<string, string>,
) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", ...headers },
  });
}

function createFakeOAuthPrisma(initialServer: Record<string, unknown>) {
  let storedServer = { ...initialServer };
  let storedUserCredential: {
    encryptedCredential: string;
    expiresAt: Date | null;
  } | null = null;

  const tx = {
    $queryRaw: vi.fn(async () => [
      {
        url: storedServer.url,
        auth_type: storedServer.authType,
        oauth_config: storedServer.oauthConfig,
        encrypted_credential: storedServer.encryptedCredential,
      },
    ]),
    gatewayMcpServer: {
      findFirst: vi.fn(async () => storedServer),
      update: vi.fn(async ({ data }: { data: Record<string, unknown> }) => {
        storedServer = { ...storedServer, ...data };
        return storedServer;
      }),
    },
    gatewayMcpUserCredential: {
      findUnique: vi.fn(async () =>
        storedUserCredential
          ? { encryptedCredential: storedUserCredential.encryptedCredential }
          : null,
      ),
      findMany: vi.fn(async () =>
        storedUserCredential
          ? [
              {
                userId: "user-1",
                encryptedCredential: storedUserCredential.encryptedCredential,
              },
            ]
          : [],
      ),
      upsert: vi.fn(
        async ({
          create,
        }: {
          create: { encryptedCredential: string; expiresAt: Date | null };
        }) => {
          storedUserCredential = {
            encryptedCredential: create.encryptedCredential,
            expiresAt: create.expiresAt,
          };
          return { id: "ucred-1" };
        },
      ),
      updateMany: vi.fn(
        async ({
          where,
          data,
        }: {
          where: { encryptedCredential?: string };
          data: { encryptedCredential: string; expiresAt: Date | null };
        }) => {
          if (
            !storedUserCredential ||
            (where.encryptedCredential !== undefined &&
              storedUserCredential.encryptedCredential !==
                where.encryptedCredential)
          ) {
            return { count: 0 };
          }
          storedUserCredential = {
            encryptedCredential: data.encryptedCredential,
            expiresAt: data.expiresAt,
          };
          return { count: 1 };
        },
      ),
      deleteMany: vi.fn(
        async ({
          where,
        }: {
          where?: { encryptedCredential?: string };
        } = {}) => {
          if (
            !storedUserCredential ||
            (where?.encryptedCredential !== undefined &&
              storedUserCredential.encryptedCredential !==
                where.encryptedCredential)
          ) {
            return { count: 0 };
          }
          storedUserCredential = null;
          return { count: 1 };
        },
      ),
    },
  };

  const prisma = {
    ...tx,
    $transaction: vi.fn(async (fn: (client: typeof tx) => unknown) => fn(tx)),
  } as unknown as PrismaClient;

  return {
    prisma,
    getServer: () => storedServer,
    setServer: (patch: Record<string, unknown>) => {
      storedServer = { ...storedServer, ...patch };
    },
    getUserCredential: () => storedUserCredential,
    setUserCredential: (
      next: { encryptedCredential: string; expiresAt: Date | null } | null,
    ) => {
      storedUserCredential = next;
    },
  };
}

describe("GatewayMcpOAuthService discovery priority & RFC 9728 security", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockRedisStore.clear();
    mockProductBaseUrl.current = "https://cloud.langfuse.com/";
  });

  it("falls back through RFC 9728 path-inserted -> root PRM and RFC 8414 -> OIDC path-appended AS discovery", async () => {
    const requestedUrls: string[] = [];
    mockFetch.mockImplementation(async (input: string) => {
      requestedUrls.push(input);
      if (input === "https://mcp.example.com/v1/mcp") {
        return new Response(null, { status: 401 });
      }
      if (
        input ===
        "https://mcp.example.com/.well-known/oauth-protected-resource/v1/mcp"
      ) {
        return new Response(null, { status: 404 });
      }
      if (
        input === "https://mcp.example.com/.well-known/oauth-protected-resource"
      ) {
        return jsonResponse({
          resource: "https://mcp.example.com/v1/mcp",
          authorization_servers: ["https://auth.example.com/tenant1"],
          scopes_supported: ["basic:read"],
        });
      }
      if (
        input ===
          "https://auth.example.com/.well-known/oauth-authorization-server/tenant1" ||
        input ===
          "https://auth.example.com/.well-known/openid-configuration/tenant1"
      ) {
        return new Response(null, { status: 404 });
      }
      if (
        input ===
        "https://auth.example.com/tenant1/.well-known/openid-configuration"
      ) {
        return jsonResponse({
          issuer: "https://auth.example.com/tenant1",
          authorization_endpoint:
            "https://auth.example.com/tenant1/oauth/authorize",
          token_endpoint: "https://auth.example.com/tenant1/oauth/token",
          jwks_uri: "https://auth.example.com/tenant1/jwks.json",
          subject_types_supported: ["public"],
          id_token_signing_alg_values_supported: ["RS256"],
          response_types_supported: ["code"],
          code_challenge_methods_supported: ["S256"],
          scopes_supported: ["basic:read", "offline_access"],
        });
      }
      return new Response(null, { status: 404 });
    });

    const service = new GatewayMcpOAuthService({} as PrismaClient);
    const metadata = await service.discoverAuthorizationServer(
      "https://mcp.example.com/v1/mcp",
    );

    expect(metadata.issuer).toBe("https://auth.example.com/tenant1");
    expect(requestedUrls).toEqual([
      "https://mcp.example.com/v1/mcp",
      "https://mcp.example.com/.well-known/oauth-protected-resource/v1/mcp",
      "https://mcp.example.com/.well-known/oauth-protected-resource",
      "https://auth.example.com/.well-known/oauth-authorization-server/tenant1",
      "https://auth.example.com/.well-known/openid-configuration/tenant1",
      "https://auth.example.com/tenant1/.well-known/openid-configuration",
    ]);
  });

  it("rejects PRM resource mismatch and cross-origin resource_metadata hint per RFC 9728 §3.3", async () => {
    const service = new GatewayMcpOAuthService({} as PrismaClient);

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
      service.discoverAuthorizationServer("https://attacker.example/mcp"),
    ).rejects.toThrow(/origin does not match/i);

    mockFetch
      .mockResolvedValueOnce(new Response(null, { status: 401 }))
      .mockResolvedValueOnce(
        jsonResponse({
          resource: "https://api.victim.example/mcp",
          authorization_servers: ["https://auth.example.com"],
        }),
      );
    await expect(
      service.discoverAuthorizationServer("https://attacker.example/mcp"),
    ).rejects.toThrow(/resource origin does not match/i);
  });
});

describe("GatewayMcpOAuthService protocol flows", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockRedisStore.clear();
    mockProductBaseUrl.current = "https://cloud.langfuse.com/";
  });

  it("rejects AS metadata when issuer does not match exactly or PKCE S256 is missing", async () => {
    const service = new GatewayMcpOAuthService({} as PrismaClient);

    mockFetch
      .mockResolvedValueOnce(new Response(null, { status: 401 }))
      .mockResolvedValueOnce(
        jsonResponse({
          resource: "https://mcp.example.com/mcp",
          authorization_servers: ["https://auth.example.com"],
        }),
      )
      .mockResolvedValueOnce(
        jsonResponse({
          issuer: "https://auth.example.com/",
          authorization_endpoint: "https://auth.example.com/authorize",
          token_endpoint: "https://auth.example.com/token",
          response_types_supported: ["code"],
          code_challenge_methods_supported: ["S256"],
        }),
      );

    await expect(
      service.discoverAuthorizationServer("https://mcp.example.com/mcp"),
    ).rejects.toThrow(/issuer does not match/i);

    mockFetch
      .mockResolvedValueOnce(new Response(null, { status: 401 }))
      .mockResolvedValueOnce(
        jsonResponse({
          resource: "https://mcp.example.com/mcp",
          authorization_servers: ["https://auth.example.com"],
        }),
      )
      .mockResolvedValueOnce(
        jsonResponse({
          issuer: "https://auth.example.com",
          authorization_endpoint: "https://auth.example.com/authorize",
          token_endpoint: "https://auth.example.com/token",
          response_types_supported: ["code"],
        }),
      );

    await expect(
      service.discoverAuthorizationServer("https://mcp.example.com/mcp"),
    ).rejects.toThrow(/PKCE S256/i);
  });

  it("prefers CIMD on public HTTPS, validates RFC 9207 iss, and aborts callback if server origin changed mid-flow", async () => {
    const fake = createFakeOAuthPrisma({
      id: "srv-1",
      organizationId: "org-1",
      name: "linear",
      url: "https://mcp.example.com/mcp",
      authType: "OAUTH_USER",
      authHeaderName: null,
      authHeaderPrefix: null,
      oauthConfig: defaultStoredOAuthConfig("automatic"),
      encryptedCredential: null,
      disabledCapabilities: [],
      createdBy: "user-1",
      createdAt: new Date(),
      updatedAt: new Date(),
    });

    const service = new GatewayMcpOAuthService(fake.prisma);

    mockFetch
      .mockResolvedValueOnce(
        new Response(null, {
          status: 401,
          headers: {
            "www-authenticate":
              'Bearer resource_metadata="https://mcp.example.com/.well-known/oauth-protected-resource/mcp", scope="read"',
          },
        }),
      )
      .mockResolvedValueOnce(
        jsonResponse({
          resource: "https://mcp.example.com/mcp",
          authorization_servers: ["https://auth.example.com"],
        }),
      )
      .mockResolvedValueOnce(
        jsonResponse({
          issuer: "https://auth.example.com",
          authorization_endpoint: "https://auth.example.com/authorize",
          token_endpoint: "https://auth.example.com/token",
          registration_endpoint: "https://auth.example.com/register",
          response_types_supported: ["code"],
          code_challenge_methods_supported: ["S256"],
          authorization_response_iss_parameter_supported: true,
          client_id_metadata_document_supported: true,
          scopes_supported: ["read", "offline_access"],
        }),
      );

    const started = await service.startAuthorization({
      organizationId: "org-1",
      serverId: "srv-1",
      session: testSession,
    });

    const authUrl = new URL(started.authorizationUrl);
    expect(authUrl.searchParams.get("client_id")).toBe(
      "https://cloud.langfuse.com/api/ai-gateway/mcp/oauth/client-metadata.json",
    );
    expect(authUrl.searchParams.get("resource")).toBe(
      "https://mcp.example.com/mcp",
    );
    expect(authUrl.searchParams.get("scope")).toBe("read offline_access");

    const state = authUrl.searchParams.get("state")!;
    const expectedChallenge = authUrl.searchParams.get("code_challenge")!;

    mockFetch.mockImplementationOnce(async (_url, init) => {
      const form = new URLSearchParams(String(init?.body ?? ""));
      expect(form.get("grant_type")).toBe("authorization_code");
      expect(form.get("code")).toBe("auth-code-123");
      expect(form.get("resource")).toBe("https://mcp.example.com/mcp");
      const verifier = form.get("code_verifier")!;
      const computed = createHash("sha256")
        .update(verifier, "utf8")
        .digest("base64url");
      expect(computed).toBe(expectedChallenge);
      return jsonResponse({
        access_token: "at_fresh_1",
        refresh_token: "rt_fresh_1",
        token_type: "Bearer",
        expires_in: 3600,
        scope: "read offline_access",
      });
    });

    const completed = await service.completeCallback({
      stateParam: state,
      codeParam: "auth-code-123",
      errorParam: null,
      issParam: "https://auth.example.com",
      browserNonce: started.browserNonce,
      session: testSession,
    });

    expect(completed.redirectPath).toContain("oauth_status=connected");
    const decrypted = GatewayMcpOAuthService.decryptUserTokenPayload(
      fake.getUserCredential()!.encryptedCredential,
    );
    expect(decrypted?.accessToken).toBe("at_fresh_1");
    expect(decrypted?.refreshToken).toBe("rt_fresh_1");

    await expect(
      service.completeCallback({
        stateParam: state,
        codeParam: "auth-code-123",
        errorParam: null,
        issParam: "https://auth.example.com",
        browserNonce: started.browserNonce,
        session: testSession,
      }),
    ).rejects.toThrow(InvalidRequestError);
  });

  it("rejects callback when RFC 9207 iss mismatches without exchanging code", async () => {
    const fake = createFakeOAuthPrisma({
      id: "srv-1",
      organizationId: "org-1",
      name: "linear",
      url: "https://mcp.example.com/mcp",
      authType: "OAUTH_USER",
      authHeaderName: null,
      authHeaderPrefix: null,
      oauthConfig: defaultStoredOAuthConfig("automatic"),
      encryptedCredential: null,
      disabledCapabilities: [],
      createdBy: "user-1",
      createdAt: new Date(),
      updatedAt: new Date(),
    });

    const service = new GatewayMcpOAuthService(fake.prisma);
    mockFetch
      .mockResolvedValueOnce(new Response(null, { status: 401 }))
      .mockResolvedValueOnce(
        jsonResponse({
          resource: "https://mcp.example.com/mcp",
          authorization_servers: ["https://auth.example.com"],
        }),
      )
      .mockResolvedValueOnce(
        jsonResponse({
          issuer: "https://auth.example.com",
          authorization_endpoint: "https://auth.example.com/authorize",
          token_endpoint: "https://auth.example.com/token",
          response_types_supported: ["code"],
          code_challenge_methods_supported: ["S256"],
          authorization_response_iss_parameter_supported: true,
          client_id_metadata_document_supported: true,
        }),
      );

    const started = await service.startAuthorization({
      organizationId: "org-1",
      serverId: "srv-1",
      session: testSession,
    });
    const state = new URL(started.authorizationUrl).searchParams.get("state")!;
    mockFetch.mockClear();

    const result = await service.completeCallback({
      stateParam: state,
      codeParam: "stolen-code",
      errorParam: null,
      issParam: "https://evil.example.com",
      browserNonce: started.browserNonce,
      session: testSession,
    });

    expect(result.redirectPath).toContain("oauth_error=issuer_mismatch");
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it("enforces issuer binding on refresh, sets backoff on transient failure, and clears dead tokens on invalid_grant", async () => {
    const expiredToken = GatewayMcpOAuthService.encryptUserTokenPayload({
      v: 1,
      kind: "oauth_token",
      accessToken: "at_expired",
      refreshToken: "rt_keep_me",
      tokenType: "Bearer",
      expiresAt: Date.now() - 10_000,
      scope: "read",
      issuer: "https://auth.example.com",
      resource: "https://mcp.example.com/mcp",
    });

    const oauthConfig = {
      ...defaultStoredOAuthConfig("automatic"),
      clientId: "cid-1",
      tokenEndpoint: "https://auth.example.com/token",
      issuer: "https://auth.example.com",
      resource: "https://mcp.example.com/mcp",
      tokenEndpointAuthMethod: "none" as const,
    };

    const fake = createFakeOAuthPrisma({
      id: "srv-1",
      organizationId: "org-1",
      name: "linear",
      url: "https://mcp.example.com/mcp",
      authType: "OAUTH_USER",
      authHeaderName: null,
      authHeaderPrefix: null,
      oauthConfig,
      encryptedCredential: null,
      disabledCapabilities: [],
      createdBy: "user-1",
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    fake.setUserCredential({
      encryptedCredential: expiredToken,
      expiresAt: new Date(Date.now() - 10_000),
    });

    const service = new GatewayMcpOAuthService(fake.prisma);

    // 1) Refuses to send refresh token to a different AS issuer
    const wrongIssuerResult = await service.resolveAccessToken({
      organizationId: "org-1",
      server: {
        id: "srv-1",
        name: "linear",
        url: "https://mcp.example.com/mcp",
        authType: "OAUTH_USER",
        oauthConfig: {
          ...oauthConfig,
          issuer: "https://other-as.example.com",
        },
        encryptedCredential: null,
      },
      userId: "user-1",
      userEncryptedCredential: expiredToken,
      isResolvePath: true,
    });
    expect(wrongIssuerResult).toEqual({ status: "missing" });
    expect(mockFetch).not.toHaveBeenCalled();

    // 2) Successful refresh without rotated refresh_token preserves rt_keep_me
    mockFetch.mockResolvedValueOnce(
      jsonResponse({
        access_token: "at_refreshed",
        token_type: "Bearer",
        expires_in: 3600,
      }),
    );

    const refreshed = await service.resolveAccessToken({
      organizationId: "org-1",
      server: {
        id: "srv-1",
        name: "linear",
        url: "https://mcp.example.com/mcp",
        authType: "OAUTH_USER",
        oauthConfig,
        encryptedCredential: null,
      },
      userId: "user-1",
      userEncryptedCredential: expiredToken,
      isResolvePath: true,
    });

    expect(refreshed).toEqual({ status: "ready", accessToken: "at_refreshed" });
    const afterRefresh = GatewayMcpOAuthService.decryptUserTokenPayload(
      fake.getUserCredential()?.encryptedCredential ?? null,
    );
    expect(afterRefresh?.refreshToken).toBe("rt_keep_me");

    // 3) Transient 503 sets Redis backoff so immediate subsequent call skips upstream fetch
    fake.setUserCredential({
      encryptedCredential: expiredToken,
      expiresAt: new Date(Date.now() - 10_000),
    });
    mockFetch.mockResolvedValueOnce(new Response(null, { status: 503 }));
    const transient = await service.resolveAccessToken({
      organizationId: "org-1",
      server: {
        id: "srv-1",
        name: "linear",
        url: "https://mcp.example.com/mcp",
        authType: "OAUTH_USER",
        oauthConfig,
        encryptedCredential: null,
      },
      userId: "user-1",
      userEncryptedCredential: expiredToken,
      isResolvePath: true,
    });
    expect(transient).toEqual({ status: "missing" });
    expect(mockFetch).toHaveBeenCalledTimes(2);

    const backedOff = await service.resolveAccessToken({
      organizationId: "org-1",
      server: {
        id: "srv-1",
        name: "linear",
        url: "https://mcp.example.com/mcp",
        authType: "OAUTH_USER",
        oauthConfig,
        encryptedCredential: null,
      },
      userId: "user-1",
      userEncryptedCredential: expiredToken,
      isResolvePath: true,
    });
    expect(backedOff).toEqual({ status: "missing" });
    expect(mockFetch).toHaveBeenCalledTimes(2);

    // 4) Permanent invalid_grant clears stored credential and returns missing
    mockRedisStore.clear();
    mockFetch.mockResolvedValueOnce(
      jsonResponse({ error: "invalid_grant" }, 400),
    );
    const dead = await service.resolveAccessToken({
      organizationId: "org-1",
      server: {
        id: "srv-1",
        name: "linear",
        url: "https://mcp.example.com/mcp",
        authType: "OAUTH_USER",
        oauthConfig,
        encryptedCredential: null,
      },
      userId: "user-1",
      userEncryptedCredential: expiredToken,
      isResolvePath: true,
    });

    expect(dead).toEqual({ status: "missing" });
    expect(fake.getUserCredential()).toBeNull();
  });

  it("keeps existing DCR binding when AS adds CIMD, and clears/revokes user tokens when AS drops CIMD", async () => {
    const userToken = GatewayMcpOAuthService.encryptUserTokenPayload({
      v: 1,
      kind: "oauth_token",
      accessToken: "at_existing",
      refreshToken: "rt_existing",
      tokenType: "Bearer",
      expiresAt: Date.now() + 3_600_000,
      scope: "read",
      issuer: "https://as.example.com",
    });

    // 1) Existing DCR server stays on DCR when AS later starts advertising CIMD.
    const dcrFake = createFakeOAuthPrisma({
      id: "srv-dcr",
      organizationId: "org-1",
      name: "linear-dcr",
      url: "https://mcp.example.com/mcp",
      authType: "OAUTH_USER",
      authHeaderName: null,
      authHeaderPrefix: null,
      oauthConfig: {
        ...defaultStoredOAuthConfig("automatic"),
        resolvedRegistrationType: "dcr",
        clientId: "dcr-existing-1",
        issuer: "https://as.example.com",
        authorizationEndpoint: "https://as.example.com/authorize",
        tokenEndpoint: "https://as.example.com/token",
        tokenEndpointAuthMethod: "none",
      },
      encryptedCredential: null,
      disabledCapabilities: [],
      createdBy: "user-1",
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    dcrFake.setUserCredential({
      encryptedCredential: userToken,
      expiresAt: new Date(Date.now() + 3_600_000),
    });

    mockFetch
      .mockResolvedValueOnce(
        new Response(null, {
          status: 401,
          headers: {
            "www-authenticate":
              'Bearer resource_metadata="https://mcp.example.com/.well-known/oauth-protected-resource"',
          },
        }),
      )
      .mockResolvedValueOnce(
        jsonResponse({
          resource: "https://mcp.example.com/mcp",
          authorization_servers: ["https://as.example.com"],
        }),
      )
      .mockResolvedValueOnce(
        jsonResponse({
          issuer: "https://as.example.com",
          authorization_endpoint: "https://as.example.com/authorize",
          token_endpoint: "https://as.example.com/token",
          response_types_supported: ["code"],
          code_challenge_methods_supported: ["S256"],
          client_id_metadata_document_supported: true,
        }),
      );

    const dcrService = new GatewayMcpOAuthService(dcrFake.prisma);
    const keptDcr = await dcrService.startAuthorization({
      organizationId: "org-1",
      serverId: "srv-dcr",
      session: testSession,
    });
    expect(
      new URL(keptDcr.authorizationUrl).searchParams.get("client_id"),
    ).toBe("dcr-existing-1");
    expect(dcrFake.getUserCredential()).not.toBeNull();

    // 2) Existing CIMD server falling back to DCR when AS drops CIMD clears & revokes user tokens.
    const cimdFake = createFakeOAuthPrisma({
      id: "srv-cimd",
      organizationId: "org-1",
      name: "linear-cimd",
      url: "https://mcp.example.com/mcp",
      authType: "OAUTH_USER",
      authHeaderName: null,
      authHeaderPrefix: null,
      oauthConfig: {
        ...defaultStoredOAuthConfig("automatic"),
        resolvedRegistrationType: "cimd",
        clientId:
          "https://cloud.langfuse.com/api/ai-gateway/mcp/oauth/client-metadata.json",
        issuer: "https://as.example.com",
        authorizationEndpoint: "https://as.example.com/authorize",
        tokenEndpoint: "https://as.example.com/token",
        revocationEndpoint: "https://as.example.com/revoke",
        tokenEndpointAuthMethod: "none",
      },
      encryptedCredential: null,
      disabledCapabilities: [],
      createdBy: "user-1",
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    cimdFake.setUserCredential({
      encryptedCredential: userToken,
      expiresAt: new Date(Date.now() + 3_600_000),
    });

    const revokedBodies: string[] = [];
    mockFetch
      .mockResolvedValueOnce(
        new Response(null, {
          status: 401,
          headers: {
            "www-authenticate":
              'Bearer resource_metadata="https://mcp.example.com/.well-known/oauth-protected-resource"',
          },
        }),
      )
      .mockResolvedValueOnce(
        jsonResponse({
          resource: "https://mcp.example.com/mcp",
          authorization_servers: ["https://as.example.com"],
        }),
      )
      .mockResolvedValueOnce(
        jsonResponse({
          issuer: "https://as.example.com",
          authorization_endpoint: "https://as.example.com/authorize",
          token_endpoint: "https://as.example.com/token",
          revocation_endpoint: "https://as.example.com/revoke",
          registration_endpoint: "https://as.example.com/register",
          response_types_supported: ["code"],
          code_challenge_methods_supported: ["S256"],
          client_id_metadata_document_supported: false,
        }),
      )
      .mockResolvedValueOnce(
        jsonResponse(
          {
            client_id: "dcr-fallback-2",
            token_endpoint_auth_method: "none",
          },
          201,
        ),
      )
      .mockImplementationOnce(async (url, init) => {
        if (String(url) === "https://as.example.com/revoke") {
          revokedBodies.push(String(init?.body ?? ""));
        }
        return new Response(null, { status: 200 });
      });

    const cimdService = new GatewayMcpOAuthService(cimdFake.prisma);
    const switchedToDcr = await cimdService.startAuthorization({
      organizationId: "org-1",
      serverId: "srv-cimd",
      session: testSession,
    });
    expect(
      new URL(switchedToDcr.authorizationUrl).searchParams.get("client_id"),
    ).toBe("dcr-fallback-2");
    expect(cimdFake.getUserCredential()).toBeNull();
    await vi.waitFor(() => {
      expect(revokedBodies).toHaveLength(1);
    });
    expect(revokedBodies[0]).toContain("token=rt_existing");
  });
});
