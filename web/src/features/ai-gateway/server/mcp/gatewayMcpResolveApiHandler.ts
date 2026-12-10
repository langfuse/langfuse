import { prisma } from "@langfuse/shared/src/db";
import { logger, traceException } from "@langfuse/shared/src/server";
import type { NextApiRequest, NextApiResponse } from "next";

import { GatewayControlPlaneError } from "@/src/features/ai-gateway/server/gatewayControlPlaneError";
import { GatewayRateLimitError } from "@/src/features/ai-gateway/server/resolve/gatewayRateLimit";
import {
  GatewayMcpResolveResponseSchema,
  GatewayMcpResolveService,
} from "./gatewayMcpResolveService";

export async function gatewayMcpResolveApiHandler({
  res,
  fastHashedSecretKey,
  serverName,
  requestBytes,
}: {
  req: NextApiRequest;
  res: NextApiResponse;
  fastHashedSecretKey: string;
  serverName: string;
  requestBytes: number;
}) {
  try {
    const service = new GatewayMcpResolveService(prisma);
    const result = await service.resolve({
      fastHashedSecretKey,
      serverName,
      requestBytes,
    });
    return res.status(200).json(GatewayMcpResolveResponseSchema.parse(result));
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
    if (error instanceof GatewayControlPlaneError) {
      if (error.status === 503) res.setHeader("Retry-After", "1");
      if (error.code) {
        res.setHeader("langfuse-gateway-error-code", error.code);
      }
      return res.status(error.status).json({ error: error.message });
    }
    logger.error("Unexpected error resolving gateway MCP request", error);
    traceException(error);
    return res.status(500).json({ error: "Internal server error" });
  }
}
