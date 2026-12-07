import { registerClient } from "@/src/features/oauth/server/clientRegistration";
import { oauthRoute } from "@/src/features/oauth/server/oauthRoute";

/** Dynamic client registration (RFC 7591) for public MCP clients. */
export default oauthRoute(["POST"], async (req, res) => {
  res.status(201).json(await registerClient(req.body));
});
