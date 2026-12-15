import { prisma } from "@langfuse/shared/src/db";
import { logger, traceException } from "@langfuse/shared/src/server";
import type { NextApiRequest, NextApiResponse } from "next";

import { GatewayApiKeyAuthenticator } from "@/src/features/ai-gateway/server/auth/gatewayApiKeyAuthenticator";
import {
  type GatewayApiFormat,
  GatewayResolveResponseSchema,
  type GatewayResolveVersion,
} from "@/src/features/ai-gateway/server/provider/registry";
import {
  enforceGatewayRateLimits,
  GatewayRateLimitError,
} from "./gatewayRateLimit";
import { GatewayResolveError, GatewayResolveService } from "./resolveService";

export async function gatewayResolveApiHandler({
  res,
  fastHashedSecretKey,
  apiFormat,
  model,
  requestBytes,
  resolveVersion = 1,
}: {
  req: NextApiRequest;
  res: NextApiResponse;
  fastHashedSecretKey: string;
  apiFormat: GatewayApiFormat;
  model: string;
  requestBytes: number;
  resolveVersion?: GatewayResolveVersion;
}) {
  try {
    const authenticator = new GatewayApiKeyAuthenticator(prisma);
    const context = await authenticator.authenticateRequest({
      fastHashedSecretKey,
      apiFormat,
      model,
      deferModelPriceCheck: true,
    });
    const service = new GatewayResolveService();
    // Pricing and policy price checks run alongside rate limiting to avoid
    // extra sequential Redis round trips. Rate-limit rejections still win.
    const pricing = service.findPricing(context);
    const modelPriceCheck = authenticator.verifyModelPrice(context);
    await enforceGatewayRateLimits({ context, requestBytes });
    await modelPriceCheck;
    const result = await service.resolve({
      context,
      apiFormat,
      pricing,
      resolveVersion,
    });
    return res.status(200).json(GatewayResolveResponseSchema.parse(result));
  } catch (error) {
    return handleGatewayResolveApiError({
      res,
      error,
      logMessage: "Unexpected error resolving gateway request",
    });
  }
}

export function handleGatewayResolveApiError({
  res,
  error,
  logMessage,
}: {
  res: NextApiResponse;
  error: unknown;
  logMessage: string;
}) {
  if (error instanceof GatewayRateLimitError) {
    res.setHeader("Retry-After", String(error.retryAfterSeconds));
    res.setHeader("langfuse-gateway-error-code", "rate_limit_exceeded");
    return res.status(error.status).json({
      error: error.message,
      limit: error.limit,
      organizationId: error.organizationId,
    });
  }
  if (error instanceof GatewayResolveError) {
    // The data plane retries a 503, so tell it when to come back rather than
    // letting it hammer a database that is already struggling.
    if (error.status === 503) res.setHeader("Retry-After", "1");
    if (error.code) {
      res.setHeader("langfuse-gateway-error-code", error.code);
    }
    return res.status(error.status).json({ error: error.message });
  }
  logger.error(logMessage, error);
  traceException(error);
  return res.status(500).json({ error: "Internal server error" });
}
