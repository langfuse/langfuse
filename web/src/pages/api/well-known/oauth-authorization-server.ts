import { getAuthorizationServerMetadata } from "@/src/features/oauth/server/config";
import { oauthRoute } from "@/src/features/oauth/server/oauthRoute";

/** Authorization server metadata (RFC 8414), served at /.well-known/oauth-authorization-server. */
export default oauthRoute(["GET"], (_req, res) => {
  res.setHeader("Cache-Control", "public, max-age=3600");
  res.status(200).json(getAuthorizationServerMetadata());
});
