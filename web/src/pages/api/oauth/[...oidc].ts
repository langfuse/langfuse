import { type NextApiRequest, type NextApiResponse } from "next";

import {
  getIssuer,
  isOAuthServerEnabled,
  OAUTH_MOUNT_PATH,
  withBasePath,
} from "@/src/features/oauth/server/config";
import { getOAuthCallback } from "@/src/features/oauth/server/provider";

// oidc-provider reads request bodies itself.
export const config = { api: { bodyParser: false, externalResolver: true } };

/**
 * Serves the OAuth 2.1 authorization server under /api/oauth. The provider
 * sees the path below the mount, and derives the mount from `originalUrl`, so
 * the URLs it builds keep the /api/oauth prefix. The server metadata reaches
 * this route through a rewrite of /.well-known/oauth-authorization-server.
 */
export default async function handler(
  req: NextApiRequest,
  res: NextApiResponse,
) {
  if (!isOAuthServerEnabled()) {
    res.status(404).json({ error: "not_found" });
    return;
  }
  const segments = req.query.oidc;
  const path = `/${(Array.isArray(segments) ? segments : [segments]).join("/")}`;
  const search = new URL(req.url ?? "/", "http://localhost").searchParams;
  search.delete("oidc");
  const query = search.size > 0 ? `?${search.toString()}` : "";

  const request = req as NextApiRequest & { originalUrl?: string };
  request.originalUrl = withBasePath(`${OAUTH_MOUNT_PATH}${path}${query}`);
  request.url = `${path}${query}`;
  // The URLs the provider builds and its cookies' Secure flag follow the
  // issuer, never a Host or X-Forwarded-* header a caller sent.
  const issuer = new URL(getIssuer());
  request.headers.host = issuer.host;
  request.headers["x-forwarded-proto"] = issuer.protocol.slice(0, -1);
  delete request.headers["x-forwarded-host"];
  await (
    await getOAuthCallback()
  )(request, res);
}
