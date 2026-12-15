import { createHash } from "node:crypto";

import { ForbiddenError, InvalidRequestError } from "@langfuse/shared";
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

import { getGatewayMcpOAuthErrorMessage } from "@/src/features/ai-gateway/constants/gatewayMcpOAuthErrors";
import { GatewayMcpOAuthService } from "@/src/features/ai-gateway/server/mcp/oauth/gatewayMcpOAuthService";
import {
  createOAuthFetch,
  defaultStoredOAuthConfig,
  discoverOAuthServerMetadata,
  encryptOAuthClientSecret,
  MAX_OAUTH_RESPONSE_BYTES,
  revokeTokensBestEffort,
  toStoredTokenPayload,
} from "@/src/features/ai-gateway/server/mcp/oauth/gatewayMcpOAuthProtocol";
import { GatewayMcpCredentialService } from "@/src/features/ai-gateway/server/mcp/servers/gatewayMcpCredentialService";
import type { OrgAuthedContext } from "@/src/server/api/trpc";

const testSession = {
  user: {
    id: "user-1",
    organizations: [{ id: "org-1", role: "OWNER" }],
  },
  policies: [
    [
      {
        id: "p-owner",
        tenantId: "organization/org-1",
        roleId: "role/owner",
        effect: "allow",
        actions: ["gateway:manage", "gateway:invoke", "gateway:read"],
        resources: ["organization/org-1"],
      },
    ],
  ],
  orgId: "org-1",
} as unknown as OrgAuthedContext["session"];

const memberSession = {
  user: {
    id: "user-2",
    organizations: [{ id: "org-1", role: "MEMBER" }],
  },
  policies: [
    [
      {
        id: "p-member",
        tenantId: "organization/org-1",
        roleId: "role/member",
        effect: "allow",
        actions: ["gateway:invoke", "gateway:read"],
        resources: ["organization/org-1"],
      },
    ],
  ],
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

function makeOAuthServer(overrides: Record<string, unknown> = {}) {
  return {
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
    ...overrides,
  };
}

function createFakeOAuthPrisma(initialServer: Record<string, unknown>) {
  let storedServer = { ...initialServer };
  let storedUserCredential: {
    encryptedCredential: string;
    expiresAt: Date | null;
  } | null = null;

  const prisma = {
    $transaction: vi.fn(async (fn: (tx: unknown) => Promise<unknown>) =>
      fn(prisma),
    ),
    $queryRaw: vi.fn(async (strings: TemplateStringsArray) => {
      const sql = strings.join(" ");
      if (sql.includes("DELETE FROM gateway_mcp_user_credentials")) {
        const deleted = storedUserCredential
          ? [{ encrypted_credential: storedUserCredential.encryptedCredential }]
          : [];
        storedUserCredential = null;
        return deleted;
      }
      return [
        { id: String(storedServer.id), updated_at: storedServer.updatedAt },
      ];
    }),
    gatewayMcpServer: {
      findFirst: vi.fn(
        async (args?: { where?: { authType?: unknown; updatedAt?: Date } }) => {
          if (
            args?.where?.authType !== undefined &&
            storedServer.authType !== args.where.authType
          ) {
            return null;
          }
          if (
            args?.where?.updatedAt instanceof Date &&
            storedServer.updatedAt instanceof Date &&
            storedServer.updatedAt.getTime() !== args.where.updatedAt.getTime()
          ) {
            return null;
          }
          return storedServer;
        },
      ),
      update: vi.fn(async ({ data }: { data: Record<string, unknown> }) => {
        if ("userCredentials" in data) storedUserCredential = null;
        const { userCredentials: _uc, ...rest } = data;
        storedServer = { ...storedServer, ...rest, updatedAt: new Date() };
        return storedServer;
      }),
      updateMany: vi.fn(
        async ({
          where,
          data,
        }: {
          where: { authType?: unknown; updatedAt?: Date };
          data: Record<string, unknown>;
        }) => {
          if (
            (where.authType !== undefined &&
              storedServer.authType !== where.authType) ||
            (where.updatedAt instanceof Date &&
              storedServer.updatedAt instanceof Date &&
              storedServer.updatedAt.getTime() !== where.updatedAt.getTime())
          ) {
            return { count: 0 };
          }
          storedServer = { ...storedServer, ...data };
          return { count: 1 };
        },
      ),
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
          return { id: "ucred-1", server: { updatedAt: new Date() } };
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
        async (args?: { where?: { encryptedCredential?: string } }) => {
          if (
            !storedUserCredential ||
            (args?.where?.encryptedCredential !== undefined &&
              storedUserCredential.encryptedCredential !==
                args.where.encryptedCredential)
          ) {
            return { count: 0 };
          }
          storedUserCredential = null;
          return { count: 1 };
        },
      ),
    },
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

    const metadata = await discoverOAuthServerMetadata(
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

  it("rejects PRM resource mismatch, cross-origin resource_metadata hint, issuer mismatch, and missing PKCE S256", async () => {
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
      discoverOAuthServerMetadata("https://attacker.example/mcp"),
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
      discoverOAuthServerMetadata("https://attacker.example/mcp"),
    ).rejects.toThrow(/resource origin does not match/i);

    mockStandardDiscovery({ issuer: "https://auth.example.com" });
    // Override AS response with trailing-slash issuer mismatch.
    mockFetch.mockReset();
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
      discoverOAuthServerMetadata("https://mcp.example.com/mcp"),
    ).rejects.toThrow(/issuer does not match/i);

    mockStandardDiscovery({ code_challenge_methods_supported: undefined });
    await expect(
      discoverOAuthServerMetadata("https://mcp.example.com/mcp"),
    ).rejects.toThrow(/PKCE S256/i);
  });

  it("prefers CIMD on public HTTPS, verifies PKCE S256 & RFC 9207 iss, and rejects replayed state or iss mismatch", async () => {
    const fake = createFakeOAuthPrisma(makeOAuthServer());
    const service = new GatewayMcpOAuthService(fake.prisma);
    mockStandardDiscovery();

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
      const computed = createHash("sha256")
        .update(form.get("code_verifier")!, "utf8")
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

    // Replayed state is rejected.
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

    // Mismatched RFC 9207 iss redirects with issuer_mismatch without calling token endpoint.
    mockStandardDiscovery();
    const second = await service.startAuthorization({
      organizationId: "org-1",
      serverId: "srv-1",
      session: testSession,
    });
    const fetchCountBefore = mockFetch.mock.calls.length;
    const mismatch = await service.completeCallback({
      stateParam: new URL(second.authorizationUrl).searchParams.get("state")!,
      codeParam: "code-evil",
      errorParam: null,
      issParam: "https://evil-as.example.com",
      browserNonce: second.browserNonce,
      session: testSession,
    });
    expect(mismatch.redirectPath).toContain("oauth_error=issuer_mismatch");
    expect(mockFetch).toHaveBeenCalledTimes(fetchCountBefore);
  });

  it("enforces issuer binding on refresh, preserves unrotated refresh tokens, and clears dead tokens on invalid_grant", async () => {
    const expiredToken = GatewayMcpOAuthService.encryptUserTokenPayload({
      v: 1,
      kind: "oauth_token",
      accessToken: "at_expired",
      refreshToken: "rt_keep_me",
      tokenType: "Bearer",
      expiresAt: Date.now() - 10_000,
      scope: "read",
      issuer: "https://as.example.com",
      resource: "https://mcp.example.com/mcp",
    });
    const oauthConfig = {
      ...defaultStoredOAuthConfig("automatic"),
      clientId: "cid-1",
      issuer: "https://as.example.com",
      tokenEndpoint: "https://as.example.com/token",
      tokenEndpointAuthMethod: "none" as const,
      resource: "https://mcp.example.com/mcp",
    };
    const fake = createFakeOAuthPrisma(makeOAuthServer({ oauthConfig }));
    fake.setUserCredential({
      encryptedCredential: expiredToken,
      expiresAt: new Date(Date.now() - 10_000),
    });

    const service = new GatewayMcpOAuthService(fake.prisma);

    // 1) Refuses to send refresh token to a different AS issuer.
    expect(
      await service.resolveAccessToken({
        organizationId: "org-1",
        server: {
          id: "srv-1",
          url: "https://mcp.example.com/mcp",
          oauthConfig: {
            ...oauthConfig,
            issuer: "https://other-as.example.com",
          },
        },
        userId: "user-1",
        userEncryptedCredential: expiredToken,
        isResolvePath: true,
      }),
    ).toEqual({ status: "missing" });
    expect(mockFetch).not.toHaveBeenCalled();

    // 2) Successful refresh without rotated refresh_token preserves rt_keep_me.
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
      GatewayMcpOAuthService.decryptUserTokenPayload(
        fake.getUserCredential()?.encryptedCredential ?? null,
      )?.refreshToken,
    ).toBe("rt_keep_me");

    // 3) invalid_client does not delete the user's stored refresh grant.
    fake.setUserCredential({
      encryptedCredential: expiredToken,
      expiresAt: new Date(Date.now() - 10_000),
    });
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
    expect(fake.getUserCredential()).not.toBeNull();

    // 4) In-flight refresh discarded if credential was revoked before write.
    mockFetch.mockImplementationOnce(async () => {
      fake.setUserCredential(null);
      return jsonResponse({
        access_token: "at_should_not_resurrect",
        token_type: "Bearer",
        expires_in: 3600,
      });
    });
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
    expect(fake.getUserCredential()).toBeNull();

    // 5) Permanent invalid_grant clears stored credential and returns missing.
    fake.setUserCredential({
      encryptedCredential: expiredToken,
      expiresAt: new Date(Date.now() - 10_000),
    });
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
    expect(fake.getUserCredential()).toBeNull();

    // 6) Base path is preserved on OAuth URLs and __proto__ error codes fall back safely.
    mockProductBaseUrl.current = "https://selfhosted.example.com/langfuse/";
    expect(GatewayMcpOAuthService.getCallbackUrl()).toBe(
      "https://selfhosted.example.com/langfuse/api/ai-gateway/mcp/oauth/callback",
    );
    expect(GatewayMcpOAuthService.buildClientMetadataDocument().client_id).toBe(
      "https://selfhosted.example.com/langfuse/api/ai-gateway/mcp/oauth/client-metadata.json",
    );
    expect(typeof getGatewayMcpOAuthErrorMessage("__proto__")).toBe("string");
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
      resource: "https://mcp.example.com/mcp",
    });

    // 1) Existing DCR server stays on DCR when AS later starts advertising CIMD.
    const dcrFake = createFakeOAuthPrisma(
      makeOAuthServer({
        oauthConfig: {
          ...defaultStoredOAuthConfig("automatic"),
          resolvedRegistrationType: "dcr",
          clientId: "dcr-existing-1",
          issuer: "https://as.example.com",
          authorizationEndpoint: "https://as.example.com/authorize",
          tokenEndpoint: "https://as.example.com/token",
          tokenEndpointAuthMethod: "none",
        },
      }),
    );
    dcrFake.setUserCredential({
      encryptedCredential: userToken,
      expiresAt: new Date(Date.now() + 3_600_000),
    });
    mockStandardDiscovery({
      issuer: "https://as.example.com",
      client_id_metadata_document_supported: true,
    });
    const keptDcr = await new GatewayMcpOAuthService(
      dcrFake.prisma,
    ).startAuthorization({
      organizationId: "org-1",
      serverId: "srv-1",
      session: testSession,
    });
    expect(
      new URL(keptDcr.authorizationUrl).searchParams.get("client_id"),
    ).toBe("dcr-existing-1");
    expect(dcrFake.getUserCredential()).not.toBeNull();

    // 2) Existing CIMD server falling back to DCR clears & revokes user tokens.
    const cimdFake = createFakeOAuthPrisma(
      makeOAuthServer({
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
      }),
    );
    cimdFake.setUserCredential({
      encryptedCredential: userToken,
      expiresAt: new Date(Date.now() + 3_600_000),
    });
    const revokedBodies: string[] = [];
    mockStandardDiscovery({
      issuer: "https://as.example.com",
      revocation_endpoint: "https://as.example.com/revoke",
      registration_endpoint: "https://as.example.com/register",
      client_id_metadata_document_supported: false,
    });
    mockFetch
      .mockResolvedValueOnce(
        jsonResponse(
          {
            client_id: "dcr-fallback-2",
            redirect_uris: [GatewayMcpOAuthService.getCallbackUrl()],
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

    const switched = await new GatewayMcpOAuthService(
      cimdFake.prisma,
    ).startAuthorization({
      organizationId: "org-1",
      serverId: "srv-1",
      session: testSession,
    });
    expect(
      new URL(switched.authorizationUrl).searchParams.get("client_id"),
    ).toBe("dcr-fallback-2");
    expect(cimdFake.getUserCredential()).toBeNull();
    await vi.waitFor(() => {
      expect(revokedBodies).toHaveLength(1);
    });
    expect(revokedBodies[0]).toContain("token=rt_existing");
  });

  it("mints and caches M2M client_credentials tokens from the required tokenUrl without runtime discovery", async () => {
    const encryptedSecret = encryptOAuthClientSecret("m2m-secret-123");
    const m2mConfig = {
      ...defaultStoredOAuthConfig("static"),
      resolvedRegistrationType: "static" as const,
      clientId: "m2m-client-1",
      hasClientSecret: true,
      tokenUrlOverride: "https://custom-idp.example.com/oauth/token",
      tokenEndpoint: "https://custom-idp.example.com/oauth/token",
      scopes: "mcp:read",
    };
    const fake = createFakeOAuthPrisma(
      makeOAuthServer({
        authType: "OAUTH_CLIENT_CREDENTIALS",
        oauthConfig: m2mConfig,
        encryptedCredential: encryptedSecret,
        updatedAt: new Date(1000),
      }),
    );
    const service = new GatewayMcpOAuthService(fake.prisma);

    // Fails closed if tokenUrl is missing (no runtime PRM discovery).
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
    ).toBeNull();
    expect(mockFetch).not.toHaveBeenCalled();

    // Direct token mint against configured tokenUrlOverride + Redis cache hit.
    mockFetch.mockImplementationOnce(async (url, init) => {
      expect(String(url)).toBe("https://custom-idp.example.com/oauth/token");
      const form = new URLSearchParams(String(init?.body ?? ""));
      expect(form.get("grant_type")).toBe("client_credentials");
      expect(form.get("scope")).toBe("mcp:read");
      expect(form.get("resource")).toBe("https://mcp.example.com/mcp");
      return jsonResponse({
        access_token: "at_m2m_override",
        token_type: "Bearer",
        expires_in: 30,
      });
    });

    const overrideServer = {
      id: "srv-1",
      url: "https://mcp.example.com/mcp",
      oauthConfig: m2mConfig,
      encryptedCredential: encryptedSecret,
      updatedAt: 2000,
    };
    const overridden = await service.resolveClientCredentialsBearerHeader({
      organizationId: "org-1",
      server: overrideServer,
      isResolvePath: false,
    });
    expect(overridden).toEqual({
      name: "Authorization",
      value: "Bearer at_m2m_override",
    });
    const fetchCountAfterShortMint = mockFetch.mock.calls.length;
    expect(
      await service.resolveClientCredentialsBearerHeader({
        organizationId: "org-1",
        server: overrideServer,
        isResolvePath: true,
      }),
    ).toEqual(overridden);
    expect(mockFetch).toHaveBeenCalledTimes(fetchCountAfterShortMint);
  });

  it("enforces admin-only rebind, preserves victim state on foreign callback, handles expires_in=0, revokes both tokens, and caps response size", async () => {
    // 1) Non-admin MEMBER is blocked from triggering org-wide OAuth rebind.
    const dcrToCimdFake = createFakeOAuthPrisma(
      makeOAuthServer({
        oauthConfig: {
          ...defaultStoredOAuthConfig("automatic"),
          resolvedRegistrationType: "dcr",
          clientId: "dcr-as1",
          hasClientSecret: true,
          issuer: "https://as1.example.com",
          tokenEndpoint: "https://as1.example.com/token",
          tokenEndpointAuthMethod: "client_secret_basic",
        },
        encryptedCredential: encryptOAuthClientSecret("as1-secret"),
      }),
    );
    mockStandardDiscovery({
      issuer: "https://as2.example.com",
      client_id_metadata_document_supported: true,
    });
    await expect(
      new GatewayMcpOAuthService(dcrToCimdFake.prisma).startAuthorization({
        organizationId: "org-1",
        serverId: "srv-1",
        session: memberSession,
      }),
    ).rejects.toThrow(ForbiddenError);
    expect(dcrToCimdFake.getServer().encryptedCredential).not.toBeNull();

    // Admin OWNER can rebind, clearing AS-1's client_secret and emitting auditLog.
    mockStandardDiscovery({
      issuer: "https://as2.example.com",
      client_id_metadata_document_supported: true,
    });
    const adminStarted = await new GatewayMcpOAuthService(
      dcrToCimdFake.prisma,
    ).startAuthorization({
      organizationId: "org-1",
      serverId: "srv-1",
      session: testSession,
    });
    expect(dcrToCimdFake.getServer().encryptedCredential).toBeNull();
    expect(
      (dcrToCimdFake.getServer().oauthConfig as { hasClientSecret: boolean })
        .hasClientSecret,
    ).toBe(false);

    // 2) Foreign callback with mismatched userId or browserNonce must NOT consume victim's Redis state.
    const stateKey = `ai-gateway:mcp-oauth:state:${adminStarted.state}`;
    await expect(
      new GatewayMcpOAuthService(dcrToCimdFake.prisma).completeCallback({
        stateParam: adminStarted.state,
        codeParam: "code-1",
        errorParam: null,
        issParam: "https://as2.example.com",
        browserNonce: "wrong-nonce",
        session: testSession,
      }),
    ).rejects.toThrow(InvalidRequestError);
    expect(mockRedisStore.has(stateKey)).toBe(true);

    await expect(
      new GatewayMcpOAuthService(dcrToCimdFake.prisma).completeCallback({
        stateParam: adminStarted.state,
        codeParam: "code-1",
        errorParam: null,
        issParam: "https://as2.example.com",
        browserNonce: adminStarted.browserNonce,
        session: memberSession,
      }),
    ).rejects.toThrow(InvalidRequestError);
    expect(mockRedisStore.has(stateKey)).toBe(true);

    // 3) expires_in: 0 is treated as immediately expired, not never-expiring.
    const zeroExpiry = toStoredTokenPayload(
      { access_token: "at_zero", token_type: "Bearer", expires_in: 0 },
      "https://as.example.com",
      "https://mcp-a.example.com/mcp",
    );
    expect(zeroExpiry.expiresAt).not.toBeNull();
    expect(zeroExpiry.expiresAt!).toBeLessThanOrEqual(Date.now());

    // 4) RFC 7009 revocation submits both refresh_token and unexpired access_token.
    const revokedHints: string[] = [];
    mockFetch.mockImplementation(async (_url, init) => {
      const form = new URLSearchParams(String(init?.body ?? ""));
      revokedHints.push(form.get("token_type_hint") ?? "");
      return new Response("", { status: 200 });
    });
    await revokeTokensBestEffort(
      {
        ...defaultStoredOAuthConfig("static"),
        clientId: "cid-1",
        revocationEndpoint: "https://as.example.com/revoke",
        tokenEndpointAuthMethod: "none",
      },
      null,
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
          resource: "https://mcp-a.example.com/mcp",
        },
      ],
    );
    expect(revokedHints).toEqual(["refresh_token", "access_token"]);

    // 5) resolveAccessToken fails closed when issuer is null or token resource origin mismatches server URL.
    const validToken = GatewayMcpOAuthService.encryptUserTokenPayload({
      v: 1,
      kind: "oauth_token",
      accessToken: "at_mcp_a",
      refreshToken: "rt_mcp_a",
      tokenType: "Bearer",
      expiresAt: Date.now() + 3_600_000,
      scope: "read",
      issuer: "https://as.example.com",
      resource: "https://mcp-a.example.com/mcp",
    });
    const service = new GatewayMcpOAuthService(dcrToCimdFake.prisma);
    expect(
      await service.resolveAccessToken({
        organizationId: "org-1",
        server: {
          id: "srv-1",
          url: "https://mcp-a.example.com/mcp",
          oauthConfig: defaultStoredOAuthConfig("automatic"),
        },
        userId: "user-1",
        userEncryptedCredential: validToken,
        isResolvePath: true,
      }),
    ).toEqual({ status: "missing" });
    expect(
      await service.resolveAccessToken({
        organizationId: "org-1",
        server: {
          id: "srv-1",
          url: "https://mcp-b.example.com/mcp",
          oauthConfig: {
            ...defaultStoredOAuthConfig("automatic"),
            issuer: "https://as.example.com",
          },
        },
        userId: "user-1",
        userEncryptedCredential: validToken,
        isResolvePath: true,
      }),
    ).toEqual({ status: "missing" });

    // 6) Static API key decryptHeader refuses to emit an OAuth token envelope.
    const credService = new GatewayMcpCredentialService({} as PrismaClient);
    expect(
      credService.decryptHeader({
        encryptedCredential: validToken,
        headerName: "Authorization",
        headerPrefix: "Bearer",
      }),
    ).toBeNull();

    // 7) createOAuthFetch rejects oversized upstream bodies (> MAX_OAUTH_RESPONSE_BYTES).
    mockFetch.mockResolvedValueOnce(
      new Response("x".repeat(MAX_OAUTH_RESPONSE_BYTES + 1), {
        status: 200,
        headers: { "content-type": "application/json" },
      }),
    );
    const boundedRes = await createOAuthFetch(5_000)(
      "https://auth.example.com/.well-known/oauth-authorization-server",
    );
    await expect(boundedRes.text()).rejects.toThrow(/maximum allowed size/i);
  });
});
