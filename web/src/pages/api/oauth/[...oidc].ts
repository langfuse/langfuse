import { type NextApiRequest, type NextApiResponse } from "next";

import {
  isOAuthServerEnabled,
  OAUTH_MOUNT_PATH,
  withBasePath,
} from "@/src/features/oauth/server/config";
import { getOAuthProvider } from "@/src/features/oauth/server/provider";

// oidc-provider reads request bodies itself.
export const config = { api: { bodyParser: false, externalResolver: true } };

/**
 * Serves the OAuth 2.1 / OpenID Connect endpoints under /api/oauth. The
 * provider sees the path below the mount, and derives the mount from
 * `originalUrl`, so the URLs it advertises keep the /api/oauth prefix.
 * Discovery documents reach this route through rewrites of /.well-known/*.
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

  const provider = await getOAuthProvider();
  const request = req as NextApiRequest & { originalUrl?: string };
  request.originalUrl = withBasePath(`${OAUTH_MOUNT_PATH}${path}${query}`);
  request.url = `${path}${query}`;
  await provider.callback()(request, res);
}
