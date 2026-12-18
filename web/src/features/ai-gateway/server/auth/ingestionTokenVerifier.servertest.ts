import { createHash, generateKeyPairSync } from "node:crypto";
import { Readable } from "node:stream";

import type { NextApiRequest } from "next";
import { describe, expect, it, vi } from "vitest";

import { signHmacSha256 } from "@/src/server/utils/hmac";
import { createEs256JwtSigner, deriveEs256KeyId } from "@/src/server/utils/jwt";
import { readOtelRequestBody } from "@/src/server/otel/otelRequestBody";
import { UnauthorizedError } from "@langfuse/shared";
import type { PrismaClient } from "@langfuse/shared/src/db";

import { verifyGatewayIngestionAuthorization } from "./ingestionTokenVerifier";

const { privateKey, publicKey } = vi.hoisted(() => ({
  privateKey: `-----BEGIN PRIVATE KEY-----
MIGHAgEAMBMGByqGSM49AgEGCCqGSM49AwEHBG0wawIBAQQgO9UaI+6vJ8r+i6e9
Jq+IyijVtDDlhQm9po9oUWBL9aWhRANCAASKwbdc48K11rY2hLvCTdeKwqxyefeH
jeV98Ug14YPox+zv3DAVejtbyJEsLK6lRzWuMiYUmR2zZD0Ow/bVHs7a
-----END PRIVATE KEY-----
`,
  publicKey: `-----BEGIN PUBLIC KEY-----
MFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAEisG3XOPCtda2NoS7wk3XisKscnn3
h43lffFINeGD6Mfs79wwFXo7W8iRLCyupUc1rjImFJkds2Q9DsP21R7O2g==
-----END PUBLIC KEY-----
`,
}));

vi.mock("@/src/env.mjs", () => ({
  env: {
    LANGFUSE_AI_GATEWAY_JWT_PUBLIC_KEY: publicKey,
    LANGFUSE_AI_GATEWAY_JWT_KEY_ID: "current",
    LANGFUSE_AI_GATEWAY_JWT_PREVIOUS_KEY_ID: undefined,
    LANGFUSE_AI_GATEWAY_JWT_PREVIOUS_PUBLIC_KEY: undefined,
    LANGFUSE_AI_GATEWAY_JWT_ISSUER: "test-issuer",
    LANGFUSE_AI_GATEWAY_JWT_AUDIENCE: "test-audience",
    LANGFUSE_AI_GATEWAY_DEPLOYED: "true",
    LANGFUSE_AI_GATEWAY_ENABLED: "false",
    LANGFUSE_AI_GATEWAY_ORGANIZATION_ID_ALLOWLIST: ["org-1"],
    LANGFUSE_AI_GATEWAY_SERVICE_KEY: "current-service-key",
    LANGFUSE_AI_GATEWAY_SERVICE_KEY_PREVIOUS: "previous-service-key",
    LANGFUSE_OTEL_INGESTION_MAX_BODY_BYTES: 20 * 1024 * 1024,
  },
}));

const INGESTION_PATH = "/api/public/otel/v1/traces";
const DEFAULT_BODY = Buffer.from('{"resourceSpans":[]}', "utf8");

const signer = createEs256JwtSigner({
  privateKey,
  keyId: "current",
  issuer: "test-issuer",
  audience: "test-audience",
});

function token(organizationId = "org-1") {
  return signer.sign({
    expiresInSeconds: 60,
    claims: {
      version: 1,
      organization_id: organizationId,
      project_id: "project-1",
      ingestion_mode: "full",
      scope: "gateway-ingest",
    },
  });
}

function gatewayAuthorization(
  ingestionToken: string,
  overrides: {
    timestamp?: number;
    secret?: string;
    method?: string;
    pathAndQuery?: string;
    body?: Buffer;
    version?: 1 | 2;
  } = {},
) {
  const timestamp = overrides.timestamp ?? Math.floor(Date.now() / 1000);
  const sha256 = (value: string | Buffer) =>
    typeof value === "string"
      ? createHash("sha256").update(value, "utf8").digest("hex")
      : createHash("sha256").update(value).digest("hex");
  const tokenHash = sha256(ingestionToken);
  if (overrides.version === 1) {
    const signature = signHmacSha256(
      ["gateway-web-v1", timestamp.toString(), tokenHash].join("\n"),
      overrides.secret ?? "current-service-key",
    );
    return `HMAC timestamp=${timestamp},signature=${signature}`;
  }
  const signature = signHmacSha256(
    [
      "gateway-web-v2",
      timestamp.toString(),
      (overrides.method ?? "POST").toUpperCase(),
      overrides.pathAndQuery ?? INGESTION_PATH,
      tokenHash,
      sha256(overrides.body ?? DEFAULT_BODY),
    ].join("\n"),
    overrides.secret ?? "current-service-key",
  );
  return `HMAC v=2,timestamp=${timestamp},signature=${signature}`;
}

function ingestionRequest(input: {
  authorization?: string;
  gatewayAuthorization?: string | string[];
  method?: string;
  url?: string;
  body?: Buffer;
}): NextApiRequest {
  const rawBody = input.body ?? DEFAULT_BODY;
  return Object.assign(Readable.from([rawBody]), {
    method: input.method ?? "POST",
    url: input.url ?? INGESTION_PATH,
    headers: {
      authorization: input.authorization,
      "langfuse-gateway-authorization": input.gatewayAuthorization,
    },
  }) as unknown as NextApiRequest;
}

function signedRequest(
  organizationId = "org-1",
  overrides: {
    timestamp?: number;
    secret?: string;
    method?: string;
    pathAndQuery?: string;
    body?: Buffer;
    version?: 1 | 2;
  } = {},
) {
  const ingestionToken = token(organizationId);
  return {
    authorization: `Bearer ${ingestionToken}`,
    gatewayAuthorization: gatewayAuthorization(ingestionToken, overrides),
    req: ingestionRequest({
      authorization: `Bearer ${ingestionToken}`,
      gatewayAuthorization: gatewayAuthorization(ingestionToken, overrides),
      body: overrides.body,
    }),
  };
}

function database(input: { project?: object | null } = {}) {
  return {
    project: {
      findFirst: vi.fn().mockResolvedValue(
        input.project === undefined
          ? {
              id: "project-1",
              organization: {
                id: "org-1",
                cloudConfig: null,
                cloudFreeTierUsageThresholdState: "OK",
              },
            }
          : input.project,
      ),
    },
  } as unknown as PrismaClient;
}

describe("verifyGatewayIngestionAuthorization with derived key config", () => {
  it.each([
    { name: "only the private key", privateKey, publicKey: undefined },
    { name: "only the public key", privateKey: undefined, publicKey },
  ])(
    "accepts tokens signed under the default key ID with $name",
    async (configured) => {
      vi.resetModules();
      vi.doMock("@/src/env.mjs", () => ({
        env: {
          LANGFUSE_AI_GATEWAY_JWT_PRIVATE_KEY: configured.privateKey,
          LANGFUSE_AI_GATEWAY_JWT_PUBLIC_KEY: configured.publicKey,
          LANGFUSE_AI_GATEWAY_JWT_KEY_ID: undefined,
          LANGFUSE_AI_GATEWAY_JWT_ISSUER: "test-issuer",
          LANGFUSE_AI_GATEWAY_JWT_AUDIENCE: "test-audience",
          LANGFUSE_AI_GATEWAY_DEPLOYED: "true",
          LANGFUSE_AI_GATEWAY_ENABLED: "false",
          LANGFUSE_AI_GATEWAY_ORGANIZATION_ID_ALLOWLIST: ["org-1"],
          LANGFUSE_AI_GATEWAY_SERVICE_KEY: "current-service-key",
          LANGFUSE_OTEL_INGESTION_MAX_BODY_BYTES: 20 * 1024 * 1024,
        },
      }));
      const { verifyGatewayIngestionAuthorization: verifyWithDerivedKeys } =
        await import("./ingestionTokenVerifier");
      const { resolveGatewayJwtKeys } = await import("./gatewayJwtKeys");

      // The signing side resolves from the private key, as resolveService does.
      const { keyId } = resolveGatewayJwtKeys({
        privateKey,
        publicKey: undefined,
        keyId: undefined,
      });
      const ingestionToken = createEs256JwtSigner({
        privateKey,
        keyId: keyId!,
        issuer: "test-issuer",
        audience: "test-audience",
      }).sign({
        expiresInSeconds: 60,
        claims: {
          version: 1,
          organization_id: "org-1",
          project_id: "project-1",
          ingestion_mode: "full",
          scope: "gateway-ingest",
        },
      });

      await expect(
        verifyWithDerivedKeys(
          ingestionRequest({
            authorization: `Bearer ${ingestionToken}`,
            gatewayAuthorization: gatewayAuthorization(ingestionToken),
          }),
          database(),
        ),
      ).resolves.toMatchObject({ scope: { projectId: "project-1" } });

      vi.doUnmock("@/src/env.mjs");
      vi.resetModules();
    },
  );

  it("accepts tokens from the previous key under its default key ID", async () => {
    const current = generateKeyPairSync("ec", { namedCurve: "P-256" });
    vi.resetModules();
    vi.doMock("@/src/env.mjs", () => ({
      env: {
        LANGFUSE_AI_GATEWAY_JWT_PRIVATE_KEY: current.privateKey
          .export({ type: "pkcs8", format: "pem" })
          .toString(),
        LANGFUSE_AI_GATEWAY_JWT_PREVIOUS_PUBLIC_KEY: publicKey,
        LANGFUSE_AI_GATEWAY_JWT_ISSUER: "test-issuer",
        LANGFUSE_AI_GATEWAY_JWT_AUDIENCE: "test-audience",
        LANGFUSE_AI_GATEWAY_DEPLOYED: "true",
        LANGFUSE_AI_GATEWAY_ENABLED: "false",
        LANGFUSE_AI_GATEWAY_ORGANIZATION_ID_ALLOWLIST: ["org-1"],
        LANGFUSE_AI_GATEWAY_SERVICE_KEY: "current-service-key",
        LANGFUSE_OTEL_INGESTION_MAX_BODY_BYTES: 20 * 1024 * 1024,
      },
    }));
    const { verifyGatewayIngestionAuthorization: verifyWithRotatedKeys } =
      await import("./ingestionTokenVerifier");

    const ingestionToken = createEs256JwtSigner({
      privateKey,
      keyId: deriveEs256KeyId(publicKey),
      issuer: "test-issuer",
      audience: "test-audience",
    }).sign({
      expiresInSeconds: 60,
      claims: {
        version: 1,
        organization_id: "org-1",
        project_id: "project-1",
        ingestion_mode: "full",
        scope: "gateway-ingest",
      },
    });

    await expect(
      verifyWithRotatedKeys(
        ingestionRequest({
          authorization: `Bearer ${ingestionToken}`,
          gatewayAuthorization: gatewayAuthorization(ingestionToken),
        }),
        database(),
      ),
    ).resolves.toMatchObject({ scope: { projectId: "project-1" } });

    vi.doUnmock("@/src/env.mjs");
    vi.resetModules();
  });

  it("stays inert instead of failing the import on an invalid private key", async () => {
    vi.resetModules();
    vi.doMock("@/src/env.mjs", () => ({
      env: {
        LANGFUSE_AI_GATEWAY_JWT_PRIVATE_KEY: "not a pem",
        LANGFUSE_AI_GATEWAY_JWT_ISSUER: "test-issuer",
        LANGFUSE_AI_GATEWAY_JWT_AUDIENCE: "test-audience",
        LANGFUSE_AI_GATEWAY_DEPLOYED: "true",
        LANGFUSE_AI_GATEWAY_ENABLED: "false",
        LANGFUSE_AI_GATEWAY_ORGANIZATION_ID_ALLOWLIST: ["org-1"],
      },
    }));
    const { verifyGatewayIngestionAuthorization: verifyWithInvalidKey } =
      await import("./ingestionTokenVerifier");

    await expect(
      verifyWithInvalidKey(
        ingestionRequest({
          authorization: `Bearer ${token()}`,
          gatewayAuthorization: undefined,
        }),
        {} as unknown as PrismaClient,
      ),
    ).resolves.toBeNull();

    vi.doUnmock("@/src/env.mjs");
    vi.resetModules();
  });
});

describe("verifyGatewayIngestionAuthorization without signing keys", () => {
  it("stays inert so the regular API-key verifier still sees the header", async () => {
    // Every deployment that never enabled the gateway is in this state. If the
    // verifier rejected here, any three-part bearer token would 401 before the
    // normal auth path ever ran.
    vi.resetModules();
    vi.doMock("@/src/env.mjs", () => ({
      env: { LANGFUSE_AI_GATEWAY_ORGANIZATION_ID_ALLOWLIST: [] },
    }));
    const { verifyGatewayIngestionAuthorization: verifyWithoutKeys } =
      await import("./ingestionTokenVerifier");

    await expect(
      verifyWithoutKeys(
        ingestionRequest({
          authorization: `Bearer ${token()}`,
          gatewayAuthorization: undefined,
        }),
        {} as unknown as PrismaClient,
      ),
    ).resolves.toBeNull();

    vi.doUnmock("@/src/env.mjs");
    vi.resetModules();
  });
});

describe("verifyGatewayIngestionAuthorization", () => {
  it("rejects tokens for organizations outside the allowlist", async () => {
    const db = database();

    const request = signedRequest("org-not-allowed");
    await expect(
      verifyGatewayIngestionAuthorization(request.req, db),
    ).rejects.toThrow("AI Gateway is not enabled for this organization");
    expect(db.project.findFirst).not.toHaveBeenCalled();
  });

  it.each([
    undefined,
    "Basic token",
    "Bearer",
    "Bearer   ",
    "bearer token",
    "Bearer token extra",
  ])("ignores a non-gateway Bearer header: %s", async (authorization) => {
    const db = database();

    await expect(
      verifyGatewayIngestionAuthorization(
        ingestionRequest({ authorization, gatewayAuthorization: undefined }),
        db,
      ),
    ).resolves.toBeNull();
    expect(db.project.findFirst).not.toHaveBeenCalled();
  });

  it("returns project authorization without API key identity and preserves body for downstream read", async () => {
    const db = database();

    const request = signedRequest();
    const req = ingestionRequest({
      authorization: `  ${request.authorization.replace("Bearer", "Bearer   ")}  `,
      gatewayAuthorization: request.gatewayAuthorization,
    });
    const result = await verifyGatewayIngestionAuthorization(req, db);
    expect(result).toMatchObject({
      validKey: true,
      scope: {
        projectId: "project-1",
        orgId: "org-1",
        publicKey: expect.stringMatching(/^gateway:/),
      },
    });
    expect(db.project.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          id: "project-1",
          orgId: "org-1",
          deletedAt: null,
        },
      }),
    );
    await expect(readOtelRequestBody(req, 1024)).resolves.toEqual(DEFAULT_BODY);
  });

  it("does not mark gateway ingestion as suspended when the organization is blocked", async () => {
    const db = database({
      project: {
        id: "project-1",
        organization: {
          id: "org-1",
          cloudConfig: null,
          cloudFreeTierUsageThresholdState: "BLOCKED",
          accessAuditLogEnabled: false,
        },
      },
    });

    const request = signedRequest();
    const result = await verifyGatewayIngestionAuthorization(request.req, db);

    expect(result).toMatchObject({
      validKey: true,
      scope: {
        projectId: "project-1",
        orgId: "org-1",
        isIngestionSuspended: false,
      },
    });
  });

  it("rejects a token for a missing project", async () => {
    const request = signedRequest();
    await expect(
      verifyGatewayIngestionAuthorization(
        request.req,
        database({ project: null }),
      ),
    ).rejects.toBeInstanceOf(UnauthorizedError);
  });

  it("accepts a signature from the previous service key", async () => {
    const request = signedRequest("org-1", {
      secret: "previous-service-key",
    });

    await expect(
      verifyGatewayIngestionAuthorization(request.req, database()),
    ).resolves.toMatchObject({ validKey: true });
  });

  it("accepts a legacy gateway-web-v1 signature during rolling deploys without draining the stream", async () => {
    const request = signedRequest("org-1", { version: 1 });

    await expect(
      verifyGatewayIngestionAuthorization(request.req, database()),
    ).resolves.toMatchObject({ validKey: true });
    await expect(readOtelRequestBody(request.req, 1024)).resolves.toEqual(
      DEFAULT_BODY,
    );
  });

  it("rejects a v2 signature with a tampered body, wrong endpoint, wrong method, or extra query", async () => {
    const ingestionToken = token();
    const validSignature = gatewayAuthorization(ingestionToken, {
      body: DEFAULT_BODY,
    });
    const resolveSignature = gatewayAuthorization(ingestionToken, {
      pathAndQuery: "/api/internal/ai-gateway/v1/resolve",
      body: DEFAULT_BODY,
    });

    for (const req of [
      ingestionRequest({
        authorization: `Bearer ${ingestionToken}`,
        gatewayAuthorization: validSignature,
        body: Buffer.from('{"resourceSpans":[{"tampered":true}]}', "utf8"),
      }),
      ingestionRequest({
        authorization: `Bearer ${ingestionToken}`,
        gatewayAuthorization: resolveSignature,
        body: DEFAULT_BODY,
      }),
      ingestionRequest({
        authorization: `Bearer ${ingestionToken}`,
        gatewayAuthorization: validSignature,
        method: "PUT",
        body: DEFAULT_BODY,
      }),
      ingestionRequest({
        authorization: `Bearer ${ingestionToken}`,
        gatewayAuthorization: validSignature,
        url: `${INGESTION_PATH}?extra=1`,
        body: DEFAULT_BODY,
      }),
    ]) {
      await expect(
        verifyGatewayIngestionAuthorization(req, database()),
      ).rejects.toBeInstanceOf(UnauthorizedError);
    }
  });

  it.each([
    ["missing", undefined],
    ["malformed", "HMAC timestamp=123,signature=invalid"],
  ])("rejects %s gateway authorization", async (_label, authorization) => {
    const ingestionToken = token();

    await expect(
      verifyGatewayIngestionAuthorization(
        ingestionRequest({
          authorization: `Bearer ${ingestionToken}`,
          gatewayAuthorization: authorization,
        }),
        database(),
      ),
    ).rejects.toBeInstanceOf(UnauthorizedError);
  });

  it("rejects stale gateway authorization", async () => {
    const request = signedRequest("org-1", {
      timestamp: Math.floor(Date.now() / 1000) - 301,
    });

    await expect(
      verifyGatewayIngestionAuthorization(request.req, database()),
    ).rejects.toBeInstanceOf(UnauthorizedError);
  });

  it("rejects a gateway signature for another ingestion token", async () => {
    const signed = signedRequest();

    await expect(
      verifyGatewayIngestionAuthorization(
        ingestionRequest({
          authorization: `Bearer ${token()}`,
          gatewayAuthorization: signed.gatewayAuthorization,
        }),
        database(),
      ),
    ).rejects.toBeInstanceOf(UnauthorizedError);
  });

  it.each([
    ["a malformed JWT", "header.payload.signature"],
    [
      "a JWT with API key identity",
      signer.sign({
        expiresInSeconds: 60,
        claims: {
          version: 1,
          organization_id: "org-1",
          project_id: "project-1",
          api_key_id: "gateway-api-key-1",
          ingestion_mode: "full",
          scope: "gateway-ingest",
        },
      }),
    ],
  ])("rejects %s", async (_label, ingestionToken) => {
    await expect(
      verifyGatewayIngestionAuthorization(
        ingestionRequest({
          authorization: `Bearer ${ingestionToken}`,
          gatewayAuthorization: gatewayAuthorization(ingestionToken),
        }),
        database(),
      ),
    ).rejects.toBeInstanceOf(UnauthorizedError);
  });
});
