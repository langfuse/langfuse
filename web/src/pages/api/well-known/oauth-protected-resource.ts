import { getMcpProtectedResourceMetadata } from "@/src/features/oauth/server/config";
import { oauthRoute } from "@/src/features/oauth/server/oauthRoute";

/** Protected resource metadata (RFC 9728) for the MCP endpoint, served at /.well-known/oauth-protected-resource[/api/public/mcp]. */
export default oauthRoute(["GET"], (_req, res) => {
  res.setHeader("Cache-Control", "public, max-age=3600");
  res.status(200).json(getMcpProtectedResourceMetadata());
});
