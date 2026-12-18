import { createHash } from "node:crypto";

import { context, propagation, trace, type Context } from "@opentelemetry/api";
import type { NextApiRequest, NextApiResponse } from "next";
import { z } from "zod/v4";

import { env } from "@/src/env.mjs";
import { verifyHmacSha256 } from "@/src/server/utils/hmac";
import { createShaHash } from "@langfuse/shared/src/server/auth/apiKeys";

import {
  GatewayApiFormatSchema,
  type GatewayApiFormat,
  type GatewayResolveVersion,
  MAX_GATEWAY_RESOLVE_VERSION,
} from "@/src/features/ai-gateway/server/provider/registry";

import { GatewayControlPlaneError } from "@/src/features/ai-gateway/server/gatewayControlPlaneError";
import { GatewayModelRoutingService } from "@/src/features/ai-gateway/server/routing/gatewayModelRoutingService";

const RESOLVE_METHOD = "POST";
const MODELS_METHOD = "GET";
const RESOLVE_PATH = "/api/internal/ai-gateway/v1/resolve";
const MCP_RESOLVE_PATH = "/api/internal/ai-gateway/v1/mcp/resolve";
const MODELS_PATH = "/api/internal/ai-gateway/v1/models";
const SPEND_LIMIT_ALERTS_PATH =
  "/api/internal/ai-gateway/v1/spend-limit-alerts";
const SPEND_LIMIT_USAGE_PATH = "/api/internal/ai-gateway/v1/spend-limit-usage";
const SIGNATURE_DOMAIN_V1 = "gateway-web-v1";
const SIGNATURE_DOMAIN_V2 = "gateway-web-v2";
const SIGNATURE_MAX_AGE_SECONDS = 5 * 60;
const EMPTY_BODY = Buffer.alloc(0);
const EMPTY_SHA256_HEX =
  "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855";
const modelRoutingService = new GatewayModelRoutingService();
const resolveBodySchema = z
  .object({
    apiFormat: GatewayApiFormatSchema,
    model: z.string(),
    requestBytes: z.number().int().nonnegative(),
  })
  .strict()
  .refine(
    ({ apiFormat, model }) =>
      modelRoutingService.resolve(model, [], apiFormat) !== null,
  );
/** Bounds a report; a key has at most one limit per interval today. */
const MAX_REPORTED_SPEND_LIMITS = 20;
const spendLimitAlertBodySchema = z
  .object({
    limits: z
      .array(
        z
          .object({
            limitId: z.string().min(1),
            // Unix milliseconds, as resolve returned them.
            countingStartedAt: z.number().int().nonnegative(),
            windowStart: z.number().int().nonnegative(),
            // Omitted for 100% by older gateways and for rolling-deploy compatibility.
            thresholdPercent: z.number().int().min(1).max(100).default(100),
          })
          .strict(),
      )
      .min(1)
      .max(MAX_REPORTED_SPEND_LIMITS)
      .refine(
        (limits) =>
          new Set(
            limits.map(
              ({ limitId, thresholdPercent }) =>
                `${limitId}:${thresholdPercent}`,
            ),
          ).size === limits.length,
        "Each limit threshold may be reported once",
      ),
  })
  .strict();
const spendLimitUsageBodySchema = z
  .object({
    apiFormat: GatewayApiFormatSchema,
    limitId: z.string().min(1),
    // Unix milliseconds, as resolve returned it.
    countingStartedAt: z.number().int().nonnegative(),
  })
  .strict();
const modelsQuerySchema = z
  .object({ api_format: GatewayApiFormatSchema })
  .strict();
const mcpResolveBodySchema = z
  .object({
    serverName: z.string().trim().min(1).max(64),
    requestBytes: z.number().int().nonnegative(),
  })
  .strict();
const GATEWAY_REQUEST_ID_HEADER = "langfuse-gateway-request-id";
const GATEWAY_REQUEST_ID_KEY = "langfuse.gateway.request.id";
const GATEWAY_RESOLVE_VERSION_HEADER = "langfuse-gateway-resolve-version";
const gatewayAuthorizationV2Schema =
  /^HMAC v=2,timestamp=(\d+),signature=([0-9a-f]{64})$/;
const gatewayAuthorizationV1Schema =
  /^HMAC timestamp=(\d+),signature=([0-9a-f]{64})$/;

type ParsedGatewayAuthorization = {
  version: 1 | 2;
  timestamp: number;
  signature: string;
};

type GatewayControlPlaneHandlerParams = {
  req: NextApiRequest;
  res: NextApiResponse;
  fastHashedSecretKey: string;
};

type GatewayResolveHandler = (
  params: GatewayControlPlaneHandlerParams & {
    apiFormat: GatewayApiFormat;
    model: string;
    requestBytes: number;
    resolveVersion: GatewayResolveVersion;
  },
) => Promise<unknown>;

type GatewaySpendLimitAlertHandler = (
  params: GatewayControlPlaneHandlerParams &
    z.infer<typeof spendLimitAlertBodySchema>,
) => Promise<unknown>;

type GatewaySpendLimitUsageHandler = (
  params: GatewayControlPlaneHandlerParams &
    z.infer<typeof spendLimitUsageBodySchema>,
) => Promise<unknown>;

type GatewayModelsHandler = (
  params: GatewayControlPlaneHandlerParams & {
    apiFormat: GatewayApiFormat;
  },
) => Promise<unknown>;

type GatewayMcpResolveHandler = (
  params: GatewayControlPlaneHandlerParams &
    z.infer<typeof mcpResolveBodySchema>,
) => Promise<unknown>;

function verifyGatewayRequestSignatureAndHashApiKey(input: {
  virtualSecretKey: string;
  gatewayAuthorization: string | string[] | undefined;
  method: string;
  routePath: string;
  requestUrl: string | undefined;
  rawBody: Buffer;
}): string {
  if (!env.LANGFUSE_AI_GATEWAY_SERVICE_KEY) {
    throw new GatewayControlPlaneError(
      "Gateway service is not configured",
      503,
    );
  }
  const serviceKeys = [
    env.LANGFUSE_AI_GATEWAY_SERVICE_KEY,
    ...(env.LANGFUSE_AI_GATEWAY_SERVICE_KEY_PREVIOUS
      ? [env.LANGFUSE_AI_GATEWAY_SERVICE_KEY_PREVIOUS]
      : []),
  ];

  if (
    !verifyGatewayRequestSignature(
      {
        credential: input.virtualSecretKey,
        gatewayAuthorization: input.gatewayAuthorization,
        method: input.method,
        routePath: input.routePath,
        requestUrl: input.requestUrl,
        rawBody: input.rawBody,
      },
      serviceKeys,
    )
  ) {
    // Coded so the gateway can tell a service-key mismatch from a rejected caller key.
    throw new GatewayControlPlaneError(
      "Invalid gateway authorization",
      401,
      "invalid_gateway_authorization",
    );
  }

  return createShaHash(input.virtualSecretKey, env.SALT);
}

/**
 * Adds the gateway's request ID to the active span and to the baggage the logger
 * copies onto every line, so Web resolution logs join the gateway's. Call it
 * only after the gateway signature is verified; the header itself is unsigned,
 * so only a single UUID is accepted.
 * @internal
 */
export function contextWithGatewayRequestId(
  req: Pick<NextApiRequest, "headers">,
  parent: Context = context.active(),
): Context {
  const requestId = singleHeader(req.headers[GATEWAY_REQUEST_ID_HEADER]);
  if (!requestId || !z.uuid().safeParse(requestId).success) return parent;

  trace.getSpan(parent)?.setAttribute(GATEWAY_REQUEST_ID_KEY, requestId);
  const baggage = (
    propagation.getBaggage(parent) ?? propagation.createBaggage()
  ).setEntry(GATEWAY_REQUEST_ID_KEY, { value: requestId });

  return propagation.setBaggage(parent, baggage);
}

export function withGatewayResolveSignatureVerification(
  handler: GatewayResolveHandler,
) {
  return withGatewayControlPlaneAuth(
    ({ body, ...params }) =>
      handler({
        ...params,
        apiFormat: body.apiFormat,
        model: body.model,
        requestBytes: body.requestBytes,
        resolveVersion: parseGatewayResolveVersion(
          params.req.headers[GATEWAY_RESOLVE_VERSION_HEADER],
        ),
      }),
    resolveBodySchema,
    RESOLVE_PATH,
  );
}

export function withGatewaySpendLimitAlertSignatureVerification(
  handler: GatewaySpendLimitAlertHandler,
) {
  return withGatewayControlPlaneAuth(
    ({ body, ...params }) => handler({ ...params, ...body }),
    spendLimitAlertBodySchema,
    SPEND_LIMIT_ALERTS_PATH,
  );
}

export function withGatewaySpendLimitUsageSignatureVerification(
  handler: GatewaySpendLimitUsageHandler,
) {
  return withGatewayControlPlaneAuth(
    ({ body, ...params }) => handler({ ...params, ...body }),
    spendLimitUsageBodySchema,
    SPEND_LIMIT_USAGE_PATH,
  );
}

export function withGatewayMcpResolveSignatureVerification(
  handler: GatewayMcpResolveHandler,
) {
  return withGatewayControlPlaneAuth(
    ({ body, ...params }) => handler({ ...params, ...body }),
    mcpResolveBodySchema,
    MCP_RESOLVE_PATH,
  );
}

export function withGatewayModelsSignatureVerification(
  handler: GatewayModelsHandler,
) {
  return async (req: NextApiRequest, res: NextApiResponse) => {
    setNoStoreHeaders(res);

    if (req.method !== MODELS_METHOD) {
      res.setHeader("Allow", MODELS_METHOD);
      return res.status(405).json({ error: "Method not allowed" });
    }

    const token = getBearerToken(req);
    if (!token) {
      return res.status(401).json({ error: "Invalid Bearer token" });
    }

    const query = modelsQuerySchema.safeParse(req.query);
    if (!query.success) {
      return res.status(400).json({ error: "Invalid request" });
    }

    try {
      const fastHashedSecretKey = verifyGatewayRequestSignatureAndHashApiKey({
        virtualSecretKey: token,
        gatewayAuthorization: req.headers["langfuse-gateway-authorization"],
        method: req.method,
        routePath: MODELS_PATH,
        requestUrl: req.url,
        rawBody: EMPTY_BODY,
      });

      return await handler({
        req,
        res,
        fastHashedSecretKey,
        apiFormat: query.data.api_format,
      });
    } catch (error) {
      if (error instanceof GatewayControlPlaneError) {
        if (error.code) {
          res.setHeader("langfuse-gateway-error-code", error.code);
        }
        return res.status(error.status).json({ error: error.message });
      }
      return res.status(500).json({ error: "Internal server error" });
    }
  };
}

function withGatewayControlPlaneAuth<Body>(
  handler: (
    params: GatewayControlPlaneHandlerParams & { body: Body },
  ) => Promise<unknown>,
  schema: z.ZodType<Body>,
  routePath: string,
) {
  return async (req: NextApiRequest, res: NextApiResponse) => {
    setNoStoreHeaders(res);

    if (req.method !== RESOLVE_METHOD) {
      res.setHeader("Allow", RESOLVE_METHOD);
      return res.status(405).json({ error: "Method not allowed" });
    }

    const token = getBearerToken(req);
    if (!token) {
      return res.status(401).json({ error: "Invalid Bearer token" });
    }

    let rawBody: Buffer;
    try {
      rawBody = await readRequestBody(req);
    } catch {
      return res.status(400).json({ error: "Invalid request" });
    }

    const body = schema.safeParse(parseJson(rawBody.toString("utf8")));
    if (!body.success) {
      return res.status(400).json({ error: "Invalid request" });
    }

    try {
      const fastHashedSecretKey = verifyGatewayRequestSignatureAndHashApiKey({
        virtualSecretKey: token,
        gatewayAuthorization: req.headers["langfuse-gateway-authorization"],
        method: req.method,
        routePath,
        requestUrl: req.url,
        rawBody,
      });

      return await context.with(contextWithGatewayRequestId(req), () =>
        handler({
          req,
          res,
          fastHashedSecretKey,
          body: body.data,
        }),
      );
    } catch (error) {
      if (error instanceof GatewayControlPlaneError) {
        if (error.code) {
          res.setHeader("langfuse-gateway-error-code", error.code);
        }
        return res.status(error.status).json({ error: error.message });
      }
      return res.status(500).json({ error: "Internal server error" });
    }
  };
}

function setNoStoreHeaders(res: NextApiResponse) {
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("Pragma", "no-cache");
}

function getBearerToken(req: NextApiRequest): string | undefined {
  const [scheme, token, ...additionalParts] = (req.headers.authorization ?? "")
    .trim()
    .split(/\s+/);
  return scheme === "Bearer" && token && additionalParts.length === 0
    ? token
    : undefined;
}

export function parseGatewayAuthorizationHeader(
  gatewayAuthorization: string | string[] | undefined,
): ParsedGatewayAuthorization | null {
  const header = singleHeader(gatewayAuthorization);
  if (!header) return null;

  const v2Match = gatewayAuthorizationV2Schema.exec(header);
  const v1Match = v2Match ? null : gatewayAuthorizationV1Schema.exec(header);
  const match = v2Match ?? v1Match;
  if (!match) return null;

  const [, timestampValue, signature] = match;
  const timestamp = Number(timestampValue);
  const now = Math.floor(Date.now() / 1000);
  if (
    !Number.isSafeInteger(timestamp) ||
    Math.abs(now - timestamp) > SIGNATURE_MAX_AGE_SECONDS
  ) {
    return null;
  }

  return {
    version: v2Match ? 2 : 1,
    timestamp,
    signature,
  };
}

export function verifyGatewayRequestSignature(
  input: {
    credential: string;
    gatewayAuthorization: string | string[] | undefined;
    method: string;
    routePath: string;
    requestUrl: string | undefined;
    rawBody: Buffer | undefined;
  },
  serviceKeys: string[],
): boolean {
  const parsed = parseGatewayAuthorizationHeader(input.gatewayAuthorization);
  if (!parsed) return false;

  if (parsed.version === 2) {
    if (input.rawBody === undefined) return false;
    return verifyHmacSha256({
      message: [
        SIGNATURE_DOMAIN_V2,
        parsed.timestamp.toString(),
        input.method.toUpperCase(),
        canonicalPathAndQuery(
          input.routePath,
          extractRawQuery(input.requestUrl),
        ),
        sha256(input.credential),
        sha256(input.rawBody),
      ].join("\n"),
      signature: parsed.signature,
      secrets: serviceKeys,
    });
  }

  // Rolling-deploy compatibility for older gateway pods that still sign
  // gateway-web-v1; remove once all deployed gateways send v=2.
  return verifyHmacSha256({
    message: [
      SIGNATURE_DOMAIN_V1,
      parsed.timestamp.toString(),
      sha256(input.credential),
    ].join("\n"),
    signature: parsed.signature,
    secrets: serviceKeys,
  });
}

function canonicalPathAndQuery(
  routePath: string,
  rawQuery: string | undefined,
): string {
  const trimmed = routePath.replace(/\/+$/, "");
  const normalizedPath = trimmed.length === 0 ? "/" : trimmed;
  const canonicalQuery = canonicalizeQuery(rawQuery);
  return canonicalQuery.length > 0
    ? `${normalizedPath}?${canonicalQuery}`
    : normalizedPath;
}

function extractRawQuery(requestUrl: string | undefined): string | undefined {
  if (!requestUrl) return undefined;
  const queryStart = requestUrl.indexOf("?");
  if (queryStart === -1) return undefined;
  const afterQuery = requestUrl.slice(queryStart + 1);
  const fragmentStart = afterQuery.indexOf("#");
  return fragmentStart === -1 ? afterQuery : afterQuery.slice(0, fragmentStart);
}

function canonicalizeQuery(rawQuery: string | undefined): string {
  if (!rawQuery) return "";
  const pairs: [string, string][] = [];
  for (const [key, value] of new URLSearchParams(rawQuery)) {
    pairs.push([encodeRfc3986(key), encodeRfc3986(value)]);
  }
  if (pairs.length === 0) return "";
  pairs.sort(([ka, va], [kb, vb]) => {
    if (ka !== kb) return ka < kb ? -1 : 1;
    if (va !== vb) return va < vb ? -1 : 1;
    return 0;
  });
  return pairs.map(([key, value]) => `${key}=${value}`).join("&");
}

function encodeRfc3986(value: string): string {
  return encodeURIComponent(value).replace(
    /[!'()*]/g,
    (ch) => `%${ch.charCodeAt(0).toString(16).toUpperCase()}`,
  );
}

function parseJson(value: string): unknown {
  try {
    return JSON.parse(value);
  } catch {
    return undefined;
  }
}

async function readRequestBody(req: NextApiRequest): Promise<Buffer> {
  if (typeof req.body === "string") return Buffer.from(req.body, "utf8");
  if (Buffer.isBuffer(req.body)) return req.body;
  if (req.body !== undefined) throw new Error("Expected an unparsed body");

  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    size += buffer.length;
    if (size > 1024) throw new Error("Gateway request body is too large");
    chunks.push(buffer);
  }
  return Buffer.concat(chunks);
}

function parseGatewayResolveVersion(
  headerValue: string | string[] | undefined,
): GatewayResolveVersion {
  const raw = singleHeader(headerValue)?.trim();
  if (!raw || !/^[1-9]\d*$/.test(raw)) return 1;
  const requested = Number.parseInt(raw, 10);
  if (!Number.isSafeInteger(requested) || requested < 1) return 1;
  return Math.min(
    requested,
    MAX_GATEWAY_RESOLVE_VERSION,
  ) as GatewayResolveVersion;
}

function singleHeader(
  value: string | string[] | undefined,
): string | undefined {
  return Array.isArray(value) ? undefined : value;
}

function sha256(value: string | Buffer): string {
  if (value.length === 0) return EMPTY_SHA256_HEX;
  const hash = createHash("sha256");
  if (typeof value === "string") {
    hash.update(value, "utf8");
  } else {
    hash.update(value);
  }
  return hash.digest("hex");
}
