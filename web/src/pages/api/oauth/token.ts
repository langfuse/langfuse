import { oauthRoute } from "@/src/features/oauth/server/oauthRoute";
import { handleTokenRequest } from "@/src/features/oauth/server/tokenService";

/** Token endpoint: authorization code (PKCE) and refresh token grants. Bodies are form-encoded or JSON. */
export default oauthRoute(["POST"], async (req, res) => {
  res.setHeader("Pragma", "no-cache");
  res.status(200).json(await handleTokenRequest(req.body));
});
