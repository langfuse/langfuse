import { prisma } from "@langfuse/shared/src/db";
import { logger, traceException } from "@langfuse/shared/src/server";
import type { NextApiRequest, NextApiResponse } from "next";

import { GatewayApiKeyAuthenticator } from "@/src/features/ai-gateway/server/auth/gatewayApiKeyAuthenticator";
import {
  type GatewayApiFormat,
  GatewayResolveResponseSchema,
} from "@/src/features/ai-gateway/server/provider/registry";
import {
  enforceGatewayRateLimits,
  GatewayRateLimitError,
} from "./gatewayRateLimit";
import { GatewayResolveError, GatewayResolveService } from "./resolveService";

export async function gatewayResolveApiHandler({
  req,
  res,
  fastHashedSecretKey,
  apiFormat,
  model,
  requestBytes,
}: {
  req: NextApiRequest;
  res: NextApiResponse;
  fastHashedSecretKey: string;
  apiFormat: GatewayApiFormat;
  model: string;
  requestBytes: number;
}) {
  try {
    const context = await new GatewayApiKeyAuthenticator(
      prisma,
    ).authenticateRequest({ fastHashedSecretKey, apiFormat, model });
    const service = new GatewayResolveService();
    // Pricing runs alongside rate limiting to save a Redis round trip. A
    // rate-limit rejection still wins, since `resolve` awaits pricing later.
    const pricing = service.findPricing(context);
    await enforceGatewayRateLimits({ context, requestBytes });
    const capabilitiesHeader = req.headers["langfuse-gateway-capabilities"];
    const capabilities = Array.isArray(capabilitiesHeader)
      ? capabilitiesHeader.join(",")
      : (capabilitiesHeader ?? "");
    const supportsGroupSpendLimits = capabilities
      .split(",")
      .map((capability) => capability.trim())
      .includes("group-spend-limits");
    const result = await service.resolve({
      context,
      apiFormat,
      pricing,
      supportsGroupSpendLimits,
    });
    return res.status(200).json(GatewayResolveResponseSchema.parse(result));
  } catch (error) {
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
    logger.error("Unexpected error resolving gateway request", error);
    traceException(error);
    return res.status(500).json({ error: "Internal server error" });
  }
}
