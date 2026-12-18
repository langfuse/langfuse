import { type NextApiRequest, type NextApiResponse } from "next";

import {
  getGatewayResource,
  getIssuer,
  getMcpResource,
  isOAuthServerEnabled,
} from "@/src/features/oauth/server/config";
import { GATEWAY_SCOPE, MCP_SCOPES } from "@/src/features/oauth/scopes";

function resources() {
  return [
    {
      resource: getMcpResource(),
      resource_name: "Langfuse MCP",
      scopes_supported: MCP_SCOPES,
    },
    {
      resource: getGatewayResource(),
      resource_name: "Langfuse AI gateway",
      scopes_supported: [GATEWAY_SCOPE],
    },
  ];
}

/**
 * Protected resource metadata (RFC 9728) for MCP and the AI gateway, which
 * clients read to find the authorization server. Served below
 * /.well-known/oauth-protected-resource at each resource's path, with or
 * without the base path, which the rewrite passes as `path`; the bare
 * well-known URL describes MCP.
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
  const segments = [req.query.path ?? []].flat();
  const path = `/${segments.join("/")}`;
  const all = resources();
  const metadata =
    segments.length === 0
      ? all[0]
      : all.find(
          ({ resource }) =>
            resource.slice(getIssuer().length) === path ||
            new URL(resource).pathname === path,
        );
  if (!metadata) {
    res.status(404).json({ error: "not_found" });
    return;
  }
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.status(200).json({
    ...metadata,
    authorization_servers: [getIssuer()],
    bearer_methods_supported: ["header"],
  });
}
