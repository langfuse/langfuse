import { prisma } from "@langfuse/shared/src/db";
import type { NextApiRequest, NextApiResponse } from "next";

import type { GatewayResolveVersion } from "@/src/features/ai-gateway/server/provider/registry";
import { handleGatewayResolveApiError } from "@/src/features/ai-gateway/server/resolve/gatewayResolveApiHandler";
import {
  GatewayMcpResolveResponseSchema,
  GatewayMcpResolveService,
} from "./gatewayMcpResolveService";

export async function gatewayMcpResolveApiHandler({
  res,
  fastHashedSecretKey,
  serverName,
  requestBytes,
  resolveVersion = 1,
}: {
  req: NextApiRequest;
  res: NextApiResponse;
  fastHashedSecretKey: string;
  serverName: string;
  requestBytes: number;
  resolveVersion?: GatewayResolveVersion;
}) {
  try {
    const service = new GatewayMcpResolveService(prisma);
    const result = await service.resolve({
      fastHashedSecretKey,
      serverName,
      requestBytes,
      resolveVersion,
    });
    return res.status(200).json(GatewayMcpResolveResponseSchema.parse(result));
  } catch (error) {
    return handleGatewayResolveApiError({
      res,
      error,
      logMessage: "Unexpected error resolving gateway MCP request",
    });
  }
}
