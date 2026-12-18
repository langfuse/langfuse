import type { NextApiRequest, NextApiResponse } from "next";

import { isGatewayMcpEnabledOnInstance } from "@/src/features/ai-gateway/server/availability";
import { GatewayMcpOAuthService } from "@/src/features/ai-gateway/server/mcp/oauth/gatewayMcpOAuthService";

/**
 * OAuth Client ID Metadata Document (draft-ietf-oauth-client-id-metadata-document-00)
 * advertised to upstream MCP authorization servers per MCP 2026-07-28.
 */
export default function handler(req: NextApiRequest, res: NextApiResponse) {
  if (!isGatewayMcpEnabledOnInstance()) {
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
