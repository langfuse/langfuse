import type { NextApiRequest, NextApiResponse } from "next";

import { prisma } from "@langfuse/shared/src/db";

import { GatewayApiKeyAuthenticator } from "@/src/features/ai-gateway/server/auth/gatewayApiKeyAuthenticator";
import {
  type GatewayApiFormat,
  GatewayModelsResponseSchema,
} from "@/src/features/ai-gateway/server/provider/registry";
import { enforceGatewayRateLimits } from "@/src/features/ai-gateway/server/resolve/gatewayRateLimit";
import { handleGatewayResolveApiError } from "@/src/features/ai-gateway/server/resolve/gatewayResolveApiHandler";

import { GatewayModelsService } from "./gatewayModelsService";

export async function gatewayModelsApiHandler({
  req,
  res,
  fastHashedSecretKey,
  apiFormat,
}: {
  req: NextApiRequest;
  res: NextApiResponse;
  fastHashedSecretKey: string;
  apiFormat: GatewayApiFormat;
}) {
  try {
    const context = await new GatewayApiKeyAuthenticator(
      prisma,
    ).authenticateModelsRequest({ fastHashedSecretKey, apiFormat });
    await enforceGatewayRateLimits({ context, requestBytes: 0 });
    const result = await new GatewayModelsService(prisma).list({
      context,
      apiFormat,
      hop: parseNextGatewayHop(req.headers["langfuse-gateway-hop"]),
    });
    return res.status(200).json(GatewayModelsResponseSchema.parse(result));
  } catch (error) {
    return handleGatewayResolveApiError({
      res,
      error,
      logMessage: "Unexpected error listing gateway models",
    });
  }
}

function parseNextGatewayHop(header: string | string[] | undefined) {
  if (typeof header !== "string") return 1;
  const parsed = Number.parseInt(header.trim(), 10);
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed + 1 : 1;
}
