import { oauthRoute } from "@/src/features/oauth/server/oauthRoute";
import { revokeToken } from "@/src/features/oauth/server/tokenService";

/** Token revocation (RFC 7009). */
export default oauthRoute(["POST"], async (req, res) => {
  await revokeToken(req.body);
  res.status(200).end();
});
