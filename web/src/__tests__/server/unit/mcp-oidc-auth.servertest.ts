/**
 * Unit tests for MCP OIDC bearer-token verification.
 *
 * These tests exercise the JWT verification + claim extraction logic in
 * isolation: they generate keys and sign tokens in-memory with `jose`, then
 * stub `createRemoteJWKSet` so the verifier resolves the local JWK without a
 * network round-trip. User and membership lookups use a mocked Prisma client.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { generateKeyPair, exportJWK, SignJWT } from "jose";
import type * as Jose from "jose";

const ISSUER = "https://idp.example.com";
const AUDIENCE = "langfuse-mcp";

const defaultEnv = {
  MCP_AUTH_OIDC_ENABLED: "true",
  MCP_AUTH_OIDC_ISSUER: ISSUER,
  MCP_AUTH_OIDC_AUDIENCE: AUDIENCE,
  MCP_AUTH_OIDC_JWKS_URI: `${ISSUER}/.well-known/jwks.json` as
    | string
    | undefined,
  MCP_AUTH_OIDC_USER_CLAIM: "email",
};
const mockEnv = vi.hoisted(() => ({}) as Record<string, string | undefined>);

vi.mock("@/src/env.mjs", () => ({ env: mockEnv }));

const mockPrisma = vi.hoisted(() => ({
  user: { findUnique: vi.fn() },
  projectMembership: { findUnique: vi.fn() },
}));

vi.mock("@langfuse/shared/src/db", () => ({ prisma: mockPrisma }));

beforeEach(() => {
  for (const key of Object.keys(mockEnv)) delete mockEnv[key];
  Object.assign(mockEnv, defaultEnv);
  mockPrisma.user.findUnique.mockReset();
  mockPrisma.projectMembership.findUnique.mockReset();
});

// Stub out the heavyweight server module so importing the OIDC module under
// test does not trigger env validation for Clickhouse/S3 etc. The test
// teardown re-imports redis/logger/ClickHouseClientManager from this module,
// so provide minimal no-op shapes for those.
vi.mock("@langfuse/shared/src/server", () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
  redis: { status: "end", disconnect: vi.fn() },
  ClickHouseClientManager: {
    getInstance: () => ({
      closeAllConnections: vi.fn().mockResolvedValue(undefined),
    }),
  },
}));

vi.mock("jose", async () => {
  const actual = await vi.importActual<typeof Jose>("jose");
  return {
    ...actual,
    createRemoteJWKSet: vi.fn(),
  };
});

// jose's generateKeyPair returns KeyLike (KeyObject | CryptoKey), not a bare
// CryptoKey; derive the exact type so this stays correct across jose versions.
type PrivateKey = Awaited<ReturnType<typeof generateKeyPair>>["privateKey"];

type Keys = {
  privateKey: PrivateKey;
  publicJwk: Awaited<ReturnType<typeof exportJWK>>;
};

async function makeKeys(): Promise<Keys> {
  const { privateKey, publicKey } = await generateKeyPair("RS256", {
    extractable: true,
  });
  const publicJwk = await exportJWK(publicKey);
  publicJwk.alg = "RS256";
  publicJwk.kid = "test-kid";
  return { privateKey, publicJwk };
}

async function signToken(
  privateKey: PrivateKey,
  payload: Record<string, unknown>,
  opts: { issuer?: string; audience?: string; expiresIn?: string } = {},
) {
  return new SignJWT(payload)
    .setProtectedHeader({ alg: "RS256", kid: "test-kid" })
    .setIssuedAt()
    .setIssuer(opts.issuer ?? ISSUER)
    .setAudience(opts.audience ?? AUDIENCE)
    .setExpirationTime(opts.expiresIn ?? "5m")
    .sign(privateKey);
}

describe("MCP OIDC auth — token verification", () => {
  let keys: Keys;

  beforeEach(async () => {
    keys = await makeKeys();
    const jose = await import("jose");
    const actual = await vi.importActual<typeof Jose>("jose");
    // Resolve every kid to our test public key so jwtVerify succeeds.
    vi.mocked(jose.createRemoteJWKSet).mockReturnValue(
      // jose's JWKSet is a function: (header) => Promise<KeyLike>.
      (async () => actual.importJWK(keys.publicJwk, "RS256")) as never,
    );
  });

  afterEach(() => {
    vi.resetModules();
  });

  it("verifies a valid token and returns the payload", async () => {
    const { verifyOidcToken } =
      await import("@/src/features/mcp/server/auth/oidc");
    const token = await signToken(keys.privateKey, {
      email: "user@example.com",
    });
    const payload = await verifyOidcToken(token);
    expect(payload.email).toBe("user@example.com");
    expect(payload.iss).toBe(ISSUER);
    expect(payload.aud).toBe(AUDIENCE);
  });

  it("rejects a token signed by a different issuer", async () => {
    const { verifyOidcToken } =
      await import("@/src/features/mcp/server/auth/oidc");
    const token = await signToken(
      keys.privateKey,
      { email: "u@x.com" },
      {
        issuer: "https://attacker.example.com",
      },
    );
    await expect(verifyOidcToken(token)).rejects.toThrow(/Invalid OIDC token/);
  });

  it("rejects a token whose audience does not match", async () => {
    const { verifyOidcToken } =
      await import("@/src/features/mcp/server/auth/oidc");
    const token = await signToken(
      keys.privateKey,
      { email: "u@x.com" },
      {
        audience: "some-other-app",
      },
    );
    await expect(verifyOidcToken(token)).rejects.toThrow(/Invalid OIDC token/);
  });

  it("rejects an expired token", async () => {
    const { verifyOidcToken } =
      await import("@/src/features/mcp/server/auth/oidc");
    const token = await new SignJWT({ email: "u@x.com" })
      .setProtectedHeader({ alg: "RS256", kid: "test-kid" })
      .setIssuedAt(Math.floor(Date.now() / 1000) - 3600)
      .setIssuer(ISSUER)
      .setAudience(AUDIENCE)
      .setExpirationTime(Math.floor(Date.now() / 1000) - 60)
      .sign(keys.privateKey);
    await expect(verifyOidcToken(token)).rejects.toThrow(/Invalid OIDC token/);
  });
});

describe("MCP OIDC auth — bearer-token extraction & enablement", () => {
  it("extracts the token from `Bearer <jwt>` (case-insensitive)", async () => {
    const { extractBearerToken } =
      await import("@/src/features/mcp/server/auth/oidc");
    expect(extractBearerToken("Bearer abc.def.ghi")).toBe("abc.def.ghi");
    expect(extractBearerToken("bearer abc.def.ghi")).toBe("abc.def.ghi");
  });

  it("returns null for a Basic auth header", async () => {
    const { extractBearerToken } =
      await import("@/src/features/mcp/server/auth/oidc");
    expect(extractBearerToken("Basic abc==")).toBeNull();
  });

  it("returns null when the header is absent", async () => {
    const { extractBearerToken } =
      await import("@/src/features/mcp/server/auth/oidc");
    expect(extractBearerToken(undefined)).toBeNull();
  });

  it("reports OIDC enabled when env is configured", async () => {
    const { isOidcEnabled } =
      await import("@/src/features/mcp/server/auth/oidc");
    expect(isOidcEnabled()).toBe(true);
  });
});

describe("MCP OIDC auth — JWKS discovery", () => {
  const PATH_ISSUER = "https://idp.example.com/realms/foo";
  const JWKS_URI = `${PATH_ISSUER}/protocol/openid-connect/certs`;
  let keys: Keys;

  beforeEach(async () => {
    keys = await makeKeys();
    mockEnv.MCP_AUTH_OIDC_ISSUER = PATH_ISSUER;
    mockEnv.MCP_AUTH_OIDC_JWKS_URI = undefined;
    const jose = await import("jose");
    const actual = await vi.importActual<typeof Jose>("jose");
    vi.mocked(jose.createRemoteJWKSet).mockClear();
    vi.mocked(jose.createRemoteJWKSet).mockReturnValue((async () =>
      actual.importJWK(keys.publicJwk, "RS256")) as never);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.resetModules();
  });

  it("uses the jwks_uri from the issuer's discovery document, keeping the issuer path", async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({ issuer: PATH_ISSUER, jwks_uri: JWKS_URI }),
        {
          status: 200,
        },
      ),
    );
    vi.stubGlobal("fetch", fetchMock);
    const jose = await import("jose");
    const { verifyOidcToken } =
      await import("@/src/features/mcp/server/auth/oidc");

    const token = await signToken(
      keys.privateKey,
      { email: "u@x.com" },
      { issuer: PATH_ISSUER },
    );
    await verifyOidcToken(token);
    await verifyOidcToken(token);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(String(fetchMock.mock.calls[0][0])).toBe(
      `${PATH_ISSUER}/.well-known/openid-configuration`,
    );
    expect(vi.mocked(jose.createRemoteJWKSet)).toHaveBeenCalledTimes(1);
    expect(String(vi.mocked(jose.createRemoteJWKSet).mock.calls[0][0])).toBe(
      JWKS_URI,
    );
  });

  it("fails with a server error when discovery fails, and retries next time", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValue(new Response("not found", { status: 404 }));
    vi.stubGlobal("fetch", fetchMock);
    const { verifyOidcToken } =
      await import("@/src/features/mcp/server/auth/oidc");

    const token = await signToken(
      keys.privateKey,
      { email: "u@x.com" },
      { issuer: PATH_ISSUER },
    );
    await expect(verifyOidcToken(token)).rejects.toThrow(
      /OIDC provider discovery failed/,
    );
    await expect(verifyOidcToken(token)).rejects.toThrow(
      /OIDC provider discovery failed/,
    );
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("does not call discovery when MCP_AUTH_OIDC_JWKS_URI is set", async () => {
    mockEnv.MCP_AUTH_OIDC_JWKS_URI = JWKS_URI;
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const { verifyOidcToken } =
      await import("@/src/features/mcp/server/auth/oidc");

    const token = await signToken(
      keys.privateKey,
      { email: "u@x.com" },
      { issuer: PATH_ISSUER },
    );
    await verifyOidcToken(token);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe("MCP OIDC auth — user and project resolution", () => {
  const PROJECT_ID = "project-1";
  let keys: Keys;

  const membership = (deletedAt: Date | null) => ({
    role: "VIEWER",
    project: { deletedAt },
    organizationMembership: {
      orgId: "org-1",
      organization: { cloudFreeTierUsageThresholdState: null },
    },
  });

  const request = (token: string) =>
    ({
      headers: {
        authorization: `Bearer ${token}`,
        "x-langfuse-project-id": PROJECT_ID,
      },
    }) as never;

  beforeEach(async () => {
    keys = await makeKeys();
    const jose = await import("jose");
    const actual = await vi.importActual<typeof Jose>("jose");
    vi.mocked(jose.createRemoteJWKSet).mockReturnValue((async () =>
      actual.importJWK(keys.publicJwk, "RS256")) as never);
  });

  afterEach(() => {
    vi.resetModules();
  });

  it("looks the user up by the lowercased email claim", async () => {
    mockPrisma.user.findUnique.mockResolvedValue({ id: "user-1" });
    mockPrisma.projectMembership.findUnique.mockResolvedValue(membership(null));
    const { resolveOidcContextFromRequest } =
      await import("@/src/features/mcp/server/auth/oidc");

    const token = await signToken(keys.privateKey, {
      email: "First.Last@Example.COM",
      email_verified: true,
    });
    const ctx = await resolveOidcContextFromRequest(request(token), token);

    expect(mockPrisma.user.findUnique).toHaveBeenCalledWith(
      expect.objectContaining({ where: { email: "first.last@example.com" } }),
    );
    expect(ctx.userId).toBe("user-1");
    expect(ctx.projectId).toBe(PROJECT_ID);
  });

  it("denies access to a soft-deleted project", async () => {
    mockPrisma.user.findUnique.mockResolvedValue({ id: "user-1" });
    mockPrisma.projectMembership.findUnique.mockResolvedValue(
      membership(new Date()),
    );
    const { resolveOidcContextFromRequest } =
      await import("@/src/features/mcp/server/auth/oidc");

    const token = await signToken(keys.privateKey, {
      email: "u@x.com",
      email_verified: true,
    });
    await expect(
      resolveOidcContextFromRequest(request(token), token),
    ).rejects.toThrow(/OIDC authentication failed/);
  });

  describe("email_verified", () => {
    const resolve = async (claims: Record<string, unknown>) => {
      mockPrisma.user.findUnique.mockResolvedValue({ id: "user-1" });
      mockPrisma.projectMembership.findUnique.mockResolvedValue(
        membership(null),
      );
      const { resolveOidcContextFromRequest } =
        await import("@/src/features/mcp/server/auth/oidc");
      const token = await signToken(keys.privateKey, claims);
      return resolveOidcContextFromRequest(request(token), token);
    };

    it("rejects an email token without email_verified", async () => {
      await expect(resolve({ email: "u@x.com" })).rejects.toThrow(
        /email is not verified/,
      );
      expect(mockPrisma.user.findUnique).not.toHaveBeenCalled();
    });

    it("rejects an email token with email_verified false", async () => {
      await expect(
        resolve({ email: "u@x.com", email_verified: false }),
      ).rejects.toThrow(/email is not verified/);
    });

    it('accepts email_verified sent as the string "true"', async () => {
      const ctx = await resolve({ email: "u@x.com", email_verified: "true" });
      expect(ctx.userId).toBe("user-1");
    });

    it("accepts an unverified email when the requirement is turned off", async () => {
      mockEnv.MCP_AUTH_OIDC_REQUIRE_EMAIL_VERIFIED = "false";
      const ctx = await resolve({ email: "u@x.com" });
      expect(ctx.userId).toBe("user-1");
    });

    it("does not require email_verified when users are matched by sub", async () => {
      mockEnv.MCP_AUTH_OIDC_USER_CLAIM = "sub";
      const ctx = await resolve({ sub: "user-1" });
      expect(ctx.userId).toBe("user-1");
      expect(mockPrisma.user.findUnique).toHaveBeenCalledWith(
        expect.objectContaining({ where: { id: "user-1" } }),
      );
    });
  });
});
