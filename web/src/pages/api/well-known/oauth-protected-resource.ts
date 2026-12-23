import { type NextApiRequest, type NextApiResponse } from "next";
import { z } from "zod";

import { GATEWAY_SCOPE, MCP_SCOPES } from "@/src/features/oauth/scopes";
import { oauthApiRoute } from "@/src/features/oauth/server/apiRoute";
import {
  GATEWAY_RESOURCE_PATH,
  getIssuer,
  MCP_RESOURCE_PATH,
} from "@/src/features/oauth/server/config";
import { stripBasePath } from "@/src/utils/redirect";

const RESOURCES = new Map<
  string,
  { resource_name: string; scopes_supported: string[] }
>([
  [
    MCP_RESOURCE_PATH,
    { resource_name: "Langfuse MCP", scopes_supported: MCP_SCOPES },
  ],
  [
    GATEWAY_RESOURCE_PATH,
    { resource_name: "Langfuse AI gateway", scopes_supported: [GATEWAY_SCOPE] },
  ],
]);

/** PathQuerySchema reads the path after the well-known segment, which the rewrite passes segment by segment. */
const PathQuerySchema = z.object({
  path: z
    .union([z.string(), z.array(z.string())])
    .default([])
    .transform((segments) => `/${[segments].flat().join("/")}`),
});

/**
 * Protected resource metadata (RFC 9728) for MCP and the AI gateway, which
 * clients read to find the authorization server. Served below
 * /.well-known/oauth-protected-resource at each resource's path, with or
 * without the base path; the bare well-known URL describes MCP.
 */
function describeResource(req: NextApiRequest, res: NextApiResponse) {
  const requested = stripBasePath(PathQuerySchema.parse(req.query).path);
  const path = requested === "/" ? MCP_RESOURCE_PATH : requested;
  const metadata = RESOURCES.get(path);
  if (!metadata) {
    res.status(404).json({ error: "not_found" });
    return;
  }
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.status(200).json({
    resource: `${getIssuer()}${path}`,
    ...metadata,
    authorization_servers: [getIssuer()],
    bearer_methods_supported: ["header"],
  });
}

export default oauthApiRoute(describeResource, "GET");
