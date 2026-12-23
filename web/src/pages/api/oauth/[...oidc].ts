import { type IncomingHttpHeaders, type IncomingMessage } from "http";

import { oauthApiRoute } from "@/src/features/oauth/server/apiRoute";
import {
  getIssuer,
  OAUTH_MOUNT_PATH,
  withBasePath,
} from "@/src/features/oauth/server/config";
import { getOAuthCallback } from "@/src/features/oauth/server/provider";

// oidc-provider reads request bodies itself.
export const config = { api: { bodyParser: false, externalResolver: true } };

/** pinToIssuer makes the URLs the provider builds, and its cookies' Secure flag, follow the issuer, never a Host or X-Forwarded-* header a caller sent. */
function pinToIssuer(headers: IncomingHttpHeaders): void {
  const issuer = new URL(getIssuer());
  headers.host = issuer.host;
  headers["x-forwarded-proto"] = issuer.protocol.slice(0, -1);
  delete headers["x-forwarded-host"];
}

/**
 * mountAtOAuthPath has the provider see the request below /api/oauth, as
 * Express mounting does: oidc-provider builds its URLs below the part of
 * `originalUrl` before `url`. Next.js leaves the base path out of `url`, and
 * keeps the requested URL for the well-known rewrites, which the provider
 * serves as they are.
 */
function mountAtOAuthPath(
  req: IncomingMessage & { originalUrl?: string },
): void {
  const url = req.url ?? "/";
  const path = url.startsWith(`${OAUTH_MOUNT_PATH}/`)
    ? url.slice(OAUTH_MOUNT_PATH.length)
    : url;
  req.originalUrl = withBasePath(`${OAUTH_MOUNT_PATH}${path}`);
  req.url = path;
}

/** Serves the OAuth 2.1 authorization server under /api/oauth, and its metadata at the well-known URLs that rewrite here. */
export default oauthApiRoute(async (req, res) => {
  pinToIssuer(req.headers);
  mountAtOAuthPath(req);
  const callback = await getOAuthCallback();
  await callback(req, res);
});
