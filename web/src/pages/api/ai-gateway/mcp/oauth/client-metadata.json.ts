import type { NextApiRequest, NextApiResponse } from "next";

import { env } from "@/src/env.mjs";
import { isGatewayMcpEnabled } from "@/src/features/ai-gateway/fns/isGatewayMcpEnabled";
import { GatewayMcpOAuthService } from "@/src/features/ai-gateway/server/mcp/servers/gatewayMcpOAuthService";

/**
 * OAuth Client ID Metadata Document (draft-ietf-oauth-client-id-metadata-document-00)
 * advertised to upstream MCP authorization servers per MCP 2026-07-28.
 */
export default function handler(req: NextApiRequest, res: NextApiResponse) {
  if (
    !isGatewayMcpEnabled({
      nodeEnv: env.NODE_ENV,
      cloudRegion: env.NEXT_PUBLIC_LANGFUSE_CLOUD_REGION,
      previewPrUrl: env.NEXT_PUBLIC_PREVIEW_PR_URL,
    })
  ) {
    res.status(404).end("Not Found");
    return;
  }

  if (req.method !== "GET") {
    res.setHeader("Allow", "GET");
    res.status(405).end("Method Not Allowed");
    return;
  }

  const document = GatewayMcpOAuthService.buildClientMetadataDocument();
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("Cache-Control", "public, max-age=3600");
  res.status(200).send(`${JSON.stringify(document, null, 2)}\n`);
}
