import { type NextApiHandler } from "next";

import { isOAuthServerEnabled } from "./config";

/**
 * oauthApiRoute serves an API route of the OAuth server, which is not found
 * while the server is off. Given a method, it answers any other with 405.
 */
export function oauthApiRoute(
  handler: NextApiHandler,
  method?: "GET" | "POST",
): NextApiHandler {
  return async (req, res) => {
    if (!isOAuthServerEnabled()) {
      res.status(404).json({ error: "not_found" });
      return;
    }
    if (method && req.method !== method) {
      res.setHeader("Allow", method);
      res.status(405).json({ error: "method_not_allowed" });
      return;
    }
    await handler(req, res);
  };
}
