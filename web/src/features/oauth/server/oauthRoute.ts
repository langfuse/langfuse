import { type NextApiRequest, type NextApiResponse } from "next";

import { logger } from "@langfuse/shared/src/server";

import { isOAuthServerEnabled } from "./config";
import { OAuthError } from "./errors";

type OAuthHandler = (req: NextApiRequest, res: NextApiResponse) => unknown;

/**
 * oauthRoute serves an authorization server endpoint: 404 while the server is
 * disabled, open CORS for the methods it allows (these endpoints carry no
 * cookies and serve browser-based public clients), `no-store`, and OAuth error
 * bodies for `OAuthError`.
 */
export function oauthRoute(methods: ("GET" | "POST")[], handler: OAuthHandler) {
  return async (req: NextApiRequest, res: NextApiResponse) => {
    if (!isOAuthServerEnabled()) {
      res.status(404).json({ error: "not_found" });
      return;
    }
    res.setHeader("Access-Control-Allow-Origin", "*");
    res.setHeader(
      "Access-Control-Allow-Methods",
      [...methods, "OPTIONS"].join(", "),
    );
    res.setHeader(
      "Access-Control-Allow-Headers",
      "Content-Type, Authorization, MCP-Protocol-Version",
    );
    res.setHeader("Cache-Control", "no-store");
    if (req.method === "OPTIONS") {
      res.status(204).end();
      return;
    }
    if (!methods.includes(req.method as "GET" | "POST")) {
      res.setHeader("Allow", methods.join(", "));
      res.status(405).json({ error: "method_not_allowed" });
      return;
    }
    try {
      await handler(req, res);
    } catch (error) {
      if (error instanceof OAuthError) {
        res.status(error.status).json(error.toJSON());
        return;
      }
      logger.error("OAuth endpoint failed", {
        path: req.url?.split("?")[0],
        error: error instanceof Error ? error.message : String(error),
      });
      res.status(500).json({
        error: "server_error",
        error_description: "Internal server error",
      });
    }
  };
}
