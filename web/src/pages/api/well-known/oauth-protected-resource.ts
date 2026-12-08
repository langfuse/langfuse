import { type NextApiRequest, type NextApiResponse } from "next";

import {
  getIssuer,
  getMcpResource,
  isOAuthServerEnabled,
} from "@/src/features/oauth/server/config";
import { MCP_SCOPES } from "@/src/features/oauth/scopes";

/**
 * Protected resource metadata (RFC 9728) for the MCP endpoint, which MCP
 * clients read to find the authorization server. Served at
 * /.well-known/oauth-protected-resource and below it at the MCP path.
 */
export default function handler(req: NextApiRequest, res: NextApiResponse) {
  if (!isOAuthServerEnabled()) {
    res.status(404).json({ error: "not_found" });
    return;
  }
  if (req.method !== "GET") {
    res.setHeader("Allow", "GET");
    res.status(405).end();
    return;
  }
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.status(200).json({
    resource: getMcpResource(),
    resource_name: "Langfuse MCP",
    authorization_servers: [getIssuer()],
    scopes_supported: MCP_SCOPES,
    bearer_methods_supported: ["header"],
  });
}
