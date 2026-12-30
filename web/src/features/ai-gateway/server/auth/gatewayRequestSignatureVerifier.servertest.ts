import { Readable } from "node:stream";

import { propagation, ROOT_CONTEXT } from "@opentelemetry/api";
import type { NextApiRequest, NextApiResponse } from "next";
import { afterEach, describe, expect, it, vi } from "vitest";

import { prisma } from "@langfuse/shared/src/db";
import { createOrgProjectAndApiKey } from "@langfuse/shared/src/server";
import { createShaHash } from "@langfuse/shared/src/server/auth/apiKeys";

import { MAX_GATEWAY_RESOLVE_VERSION } from "@/src/features/ai-gateway/server/provider/registry";
import { hashOAuthCredential } from "@/src/features/oauth/server/utils";

import { signGatewayAuthorization } from "./__tests__/signGatewayRequest";
import {
  contextWithGatewayRequestId,
  verifyGatewayRequestSignature,
  withGatewayModelsSignatureVerification,
  withGatewayResolveSignatureVerification,
  withGatewaySpendLimitAlertSignatureVerification,
} from "./gatewayRequestSignatureVerifier";

vi.mock("@/src/env.mjs", () => ({
  env: {
    LANGFUSE_AI_GATEWAY_SERVICE_KEY: "current-service-secret",
    LANGFUSE_AI_GATEWAY_SERVICE_KEY_PREVIOUS: "previous-service-secret",
    LANGFUSE_AI_GATEWAY_DEPLOYED: "true",
    LANGFUSE_AI_GATEWAY_ENABLED: "false",
    LANGFUSE_AI_GATEWAY_ORGANIZATION_ID_ALLOWLIST: ["org-1"],
    SALT: "test-salt",
  },
}));

const now = new Date("2026-09-07T12:00:00.000Z");

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

function response() {
  const res = {
    setHeader: vi.fn(),
    status: vi.fn(),
    json: vi.fn(),
  };
  res.status.mockReturnValue(res);
  res.json.mockReturnValue(res);
  return res as unknown as NextApiResponse;
}

const RESOLVE_PATH = "/api/internal/ai-gateway/v1/resolve";
const MODELS_PATH = "/api/internal/ai-gateway/v1/models";

function request(input: {
  authorization?: string;
  gatewayAuthorization?: string;
  resolveVersion?: string | string[];
  body?: string;
  method?: string;
  url?: string;
  query?: NextApiRequest["query"];
}) {
  return Object.assign(Readable.from([input.body ?? ""]), {
    method: input.method ?? "POST",
    url: input.url,
    headers: {
      authorization: input.authorization,
      "langfuse-gateway-authorization": input.gatewayAuthorization,
      ...(input.resolveVersion !== undefined
        ? { "langfuse-gateway-resolve-version": input.resolveVersion }
        : {}),
    },
    body: undefined,
    query: input.query ?? {},
  }) as unknown as NextApiRequest;
}

function gatewayAuthorization(input: {
  secret: string;
  timestamp?: number;
  key?: string;
  method?: string;
  pathAndQuery?: string;
  body?: string;
  version?: 1 | 2;
}) {
  return signGatewayAuthorization({
    secret: input.secret,
    credential: input.key ?? "sk-lf-gateway",
    timestamp: input.timestamp ?? Math.floor(now.getTime() / 1000),
    method: input.method,
    pathAndQuery: input.pathAndQuery,
    body: input.body,
    version: input.version,
  });
}

describe("withGatewayResolveSignatureVerification", () => {
  it.each([
    undefined,
    "Basic sk-lf-gateway",
    "Bearer",
    "Bearer   ",
    "bearer sk-lf-gateway",
    "Bearer sk-lf-gateway extra",
  ])("rejects an invalid Bearer header: %s", async (authorization) => {
    const handler = vi.fn();
    const res = response();

    await withGatewayResolveSignatureVerification(handler)(
      request({
        authorization,
        body: '{"apiFormat":"openai.responses"}',
      }),
      res,
    );

    expect(res.status).toHaveBeenCalledWith(401);
    expect(res.json).toHaveBeenCalledWith({ error: "Invalid Bearer token" });
    expect(handler).not.toHaveBeenCalled();
  });

  it("matches the Rust gateway-web-v2 shared fixtures", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(1_800_000_000 * 1000));
    const secret = "gateway-web-test-secret-not-for-production";

    expect(
      verifyGatewayRequestSignature(
        {
          credential: "gw_test_alice",
          gatewayAuthorization:
            "HMAC v=2,timestamp=1800000000,signature=50e825d69f7ab5689f7f34094ab3a111a6bf673a586034e0631450a58713eaa3",
          method: "POST",
          routePath: RESOLVE_PATH,
          requestUrl: RESOLVE_PATH,
          rawBody: Buffer.from(
            '{"apiFormat":"openai.responses","model":"primary:gpt-4.1","requestBytes":0}',
            "utf8",
          ),
        },
        [secret],
      ),
    ).toBe(true);

    expect(
      verifyGatewayRequestSignature(
        {
          credential: "gw_test_alice",
          gatewayAuthorization:
            "HMAC v=2,timestamp=1800000000,signature=3eb7a6dfa33e9b98583206d4c81029ed9f1bd2e93f6a416537b9a9ffd57f829f",
          method: "GET",
          routePath: MODELS_PATH,
          requestUrl: `${MODELS_PATH}?api_format=openai.responses`,
          rawBody: Buffer.alloc(0),
        },
        [secret],
      ),
    ).toBe(true);
  });

  it.each(["current-service-secret", "previous-service-secret"])(
    "verifies the RFC payload with configured secret %s",
    async (secret) => {
      vi.useFakeTimers();
      vi.setSystemTime(now);
      const body =
        '{ "apiFormat": "openai.responses", "model": "gpt-5", "requestBytes": 512 }\n';
      const req = request({
        authorization: "  Bearer   sk-lf-gateway  ",
        gatewayAuthorization: gatewayAuthorization({ secret, body }),
        url: RESOLVE_PATH,
        body,
      });
      const res = response();
      const handler = vi.fn().mockResolvedValue(undefined);

      await withGatewayResolveSignatureVerification(handler)(req, res);

      expect(handler).toHaveBeenCalledWith({
        req,
        res,
        fastHashedSecretKey: createShaHash("sk-lf-gateway", "test-salt"),
        apiFormat: "openai.responses",
        model: "gpt-5",
        requestBytes: 512,
        resolveVersion: 1,
      });
    },
  );

  it.each([
    ["explicit v1", "1", 1],
    ["explicit v2", "2", 2],
    [
      "newer version clamped to max supported",
      String(MAX_GATEWAY_RESOLVE_VERSION + 1),
      MAX_GATEWAY_RESOLVE_VERSION,
    ],
    ["malformed header falls back to v1", "v2", 1],
  ])(
    "negotiates langfuse-gateway-resolve-version for %s",
    async (_, resolveVersionHeader, expected) => {
      vi.useFakeTimers();
      vi.setSystemTime(now);
      const handler = vi.fn().mockResolvedValue(undefined);
      const body =
        '{"apiFormat":"openai.responses","model":"gpt-5","requestBytes":0}';
      const req = request({
        authorization: "Bearer sk-lf-gateway",
        gatewayAuthorization: gatewayAuthorization({
          secret: "current-service-secret",
          body,
        }),
        resolveVersion: resolveVersionHeader,
        url: RESOLVE_PATH,
        body,
      });
      const res = response();

      await withGatewayResolveSignatureVerification(handler)(req, res);

      expect(handler).toHaveBeenCalledWith(
        expect.objectContaining({ resolveVersion: expected }),
      );
    },
  );

  it.each(["production: ", "production:\t"])(
    "rejects a whitespace-only provider model in %j",
    async (model) => {
      const handler = vi.fn();
      const res = response();

      await withGatewayResolveSignatureVerification(handler)(
        request({
          authorization: "Bearer sk-lf-gateway",
          body: JSON.stringify({
            apiFormat: "openai.responses",
            model,
            requestBytes: 0,
          }),
        }),
        res,
      );

      expect(res.status).toHaveBeenCalledWith(400);
      expect(res.json).toHaveBeenCalledWith({ error: "Invalid request" });
      expect(handler).not.toHaveBeenCalled();
    },
  );

  it("rejects a missing Bearer token on the models endpoint", async () => {
    const handler = vi.fn();
    const res = response();

    await withGatewayModelsSignatureVerification(handler)(
      request({ method: "GET", query: { api_format: "anthropic.messages" } }),
      res,
    );

    expect(res.status).toHaveBeenCalledWith(401);
    expect(res.json).toHaveBeenCalledWith({ error: "Invalid Bearer token" });
    expect(handler).not.toHaveBeenCalled();
  });

  it("accepts a v2 signature bound to the models endpoint and query", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(now);
    const handler = vi.fn().mockResolvedValue(undefined);
    const req = request({
      method: "GET",
      url: `${MODELS_PATH}?api_format=anthropic.messages`,
      authorization: "Bearer sk-lf-gateway",
      gatewayAuthorization: gatewayAuthorization({
        secret: "current-service-secret",
        method: "GET",
        pathAndQuery: `${MODELS_PATH}?api_format=anthropic.messages`,
      }),
      query: { api_format: "anthropic.messages" },
    });
    const res = response();

    await withGatewayModelsSignatureVerification(handler)(req, res);

    expect(handler).toHaveBeenCalledWith({
      req,
      res,
      fastHashedSecretKey: createShaHash("sk-lf-gateway", "test-salt"),
      apiFormat: "anthropic.messages",
    });
  });

  it("hashes an OAuth access token the way the OAuth server stores it", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(now);
    const token = "oauth-access-token";
    const handler = vi.fn().mockResolvedValue(undefined);
    const req = request({
      method: "GET",
      url: `${MODELS_PATH}?api_format=anthropic.messages`,
      authorization: `Bearer ${token}`,
      gatewayAuthorization: gatewayAuthorization({
        secret: "current-service-secret",
        key: token,
        method: "GET",
        pathAndQuery: `${MODELS_PATH}?api_format=anthropic.messages`,
      }),
      query: { api_format: "anthropic.messages" },
    });

    await withGatewayModelsSignatureVerification(handler)(req, response());

    expect(handler).toHaveBeenCalledWith(
      expect.objectContaining({
        fastHashedSecretKey: hashOAuthCredential(token),
      }),
    );
  });

  it("looks up a secret key without the sk-lf- prefix as an API key, as before OAuth", async () => {
    const secret = "secret-from-before-the-prefix";
    const { orgId, publicKey } = await createOrgProjectAndApiKey();
    await prisma.apiKey.update({
      where: { publicKey },
      data: { fastHashedSecretKey: createShaHash(secret, "test-salt") },
    });
    const handler = vi.fn().mockResolvedValue(undefined);
    const pathAndQuery = `${MODELS_PATH}?api_format=anthropic.messages`;

    try {
      await withGatewayModelsSignatureVerification(handler)(
        request({
          method: "GET",
          url: pathAndQuery,
          authorization: `Bearer ${secret}`,
          gatewayAuthorization: gatewayAuthorization({
            secret: "current-service-secret",
            key: secret,
            method: "GET",
            pathAndQuery,
            timestamp: Math.floor(Date.now() / 1000),
          }),
          query: { api_format: "anthropic.messages" },
        }),
        response(),
      );

      expect(handler).toHaveBeenCalledWith(
        expect.objectContaining({
          fastHashedSecretKey: createShaHash(secret, "test-salt"),
        }),
      );
    } finally {
      await prisma.organization.delete({ where: { id: orgId } });
    }
  });

  it("rejects replaying a /resolve signature on another endpoint, tampered body/query, or stripped v=2", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(now);
    const body =
      '{"apiFormat":"openai.responses","model":"gpt-5","requestBytes":0}';
    const resolveHeader = gatewayAuthorization({
      secret: "current-service-secret",
      body,
    });
    const expectRejected = async (
      verify: (
        h: () => Promise<unknown>,
      ) => (req: NextApiRequest, res: NextApiResponse) => Promise<unknown>,
      req: NextApiRequest,
    ) => {
      const res = response();
      const handler = vi.fn<() => Promise<unknown>>();
      await verify(handler)(req, res);
      expect(res.status).toHaveBeenCalledWith(401);
      expect(handler).not.toHaveBeenCalled();
    };

    await expectRejected(
      withGatewaySpendLimitAlertSignatureVerification,
      request({
        authorization: "Bearer sk-lf-gateway",
        gatewayAuthorization: resolveHeader,
        url: "/api/internal/ai-gateway/v1/spend-limit-alerts",
        body: JSON.stringify({
          limits: [{ limitId: "lim-1", countingStartedAt: 1, windowStart: 1 }],
        }),
      }),
    );
    await expectRejected(
      withGatewayModelsSignatureVerification,
      request({
        method: "GET",
        authorization: "Bearer sk-lf-gateway",
        gatewayAuthorization: gatewayAuthorization({
          secret: "current-service-secret",
          method: "GET",
          pathAndQuery: `${MODELS_PATH}?api_format=openai.responses`,
        }),
        url: `${MODELS_PATH}?api_format=anthropic.messages`,
        query: { api_format: "anthropic.messages" },
      }),
    );
    for (const tampered of [
      {
        url: RESOLVE_PATH,
        body: '{"apiFormat":"openai.responses","model":"gpt-4.1","requestBytes":0}',
        header: resolveHeader,
      },
      { url: `${RESOLVE_PATH}?extra=1`, body, header: resolveHeader },
      {
        url: RESOLVE_PATH,
        body,
        header: resolveHeader.replace("HMAC v=2,", "HMAC "),
      },
    ]) {
      await expectRejected(
        withGatewayResolveSignatureVerification,
        request({
          authorization: "Bearer sk-lf-gateway",
          gatewayAuthorization: tampered.header,
          url: tampered.url,
          body: tampered.body,
        }),
      );
    }
  });

  it("accepts legacy gateway-web-v1 signatures during rolling deploys", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(now);
    const handler = vi.fn().mockResolvedValue(undefined);

    await withGatewayResolveSignatureVerification(handler)(
      request({
        authorization: "Bearer sk-lf-gateway",
        gatewayAuthorization: gatewayAuthorization({
          secret: "current-service-secret",
          version: 1,
        }),
        url: RESOLVE_PATH,
        body: '{"apiFormat":"openai.responses","model":"gpt-5","requestBytes":0}',
      }),
      response(),
    );

    expect(handler).toHaveBeenCalledTimes(1);
  });

  it("rejects a signature made for a different gateway key", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(now);
    const handler = vi.fn();
    const res = response();
    const body =
      '{"apiFormat":"openai.responses","model":"gpt-5","requestBytes":0}';

    await withGatewayResolveSignatureVerification(handler)(
      request({
        authorization: "Bearer sk-lf-gateway",
        gatewayAuthorization: gatewayAuthorization({
          secret: "current-service-secret",
          key: "sk-other-gateway",
          body,
        }),
        url: RESOLVE_PATH,
        body,
      }),
      res,
    );

    expect(res.status).toHaveBeenCalledWith(401);
    expect(res.setHeader).toHaveBeenCalledWith(
      "langfuse-gateway-error-code",
      "invalid_gateway_authorization",
    );
    expect(handler).not.toHaveBeenCalled();
  });

  it("rejects stale signatures and headers containing a key id", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(now);
    const body =
      '{"apiFormat":"openai.responses","model":"gpt-5","requestBytes":0}';
    const staleHeader = gatewayAuthorization({
      secret: "current-service-secret",
      timestamp: Math.floor(now.getTime() / 1000) - 301,
      body,
    });

    for (const header of [staleHeader, `${staleHeader},keyid=current`]) {
      const handler = vi.fn();
      const res = response();
      await withGatewayResolveSignatureVerification(handler)(
        request({
          authorization: "Bearer sk-lf-gateway",
          gatewayAuthorization: header,
          url: RESOLVE_PATH,
          body,
        }),
        res,
      );
      expect(res.status).toHaveBeenCalledWith(401);
      expect(handler).not.toHaveBeenCalled();
    }
  });
});

describe("contextWithGatewayRequestId", () => {
  const requestId = "0192b6f4-6c1e-7a3b-8c4d-5e6f7a8b9c0d";
  const loggedRequestId = (headers: NextApiRequest["headers"]) =>
    propagation
      .getBaggage(
        contextWithGatewayRequestId(
          { headers } as NextApiRequest,
          ROOT_CONTEXT,
        ),
      )
      ?.getEntry("langfuse.gateway.request.id")?.value;

  it("adds the gateway request ID to the log context", () => {
    expect(loggedRequestId({ "langfuse-gateway-request-id": requestId })).toBe(
      requestId,
    );
  });

  it.each([
    ["missing", {}],
    ["not a UUID", { "langfuse-gateway-request-id": "req\ninjected" }],
    ["repeated", { "langfuse-gateway-request-id": [requestId, requestId] }],
  ])("ignores a %s request ID", (_, headers) => {
    expect(loggedRequestId(headers)).toBeUndefined();
  });
});
