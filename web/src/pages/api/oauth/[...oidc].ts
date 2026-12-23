import { type IncomingHttpHeaders, type IncomingMessage } from "http";

import { oauthApiRoute } from "@/src/features/oauth/server/http";
import {
  getIssuer,
  OAUTH_MOUNT_PATH,
  withBasePath,
} from "@/src/features/oauth/server/utils";
import { getOAuthServer } from "@/src/features/oauth/server/provider";

// oidc-provider reads request bodies itself.
export const config = { api: { bodyParser: false, externalResolver: true } };

/**
 * MAX_URL_LENGTH bounds what a signed-out caller can have stored: the provider
 * keeps every authorization request while the user decides. A request for all
 * scopes takes about 1,300 characters.
 */
const MAX_URL_LENGTH = 4096;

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
  if ((req.url ?? "").length > MAX_URL_LENGTH) {
    res.setHeader("Cache-Control", "no-store");
    res.status(414).json({ error: "uri_too_long" });
    return;
  }
  pinToIssuer(req.headers);
  mountAtOAuthPath(req);
  await getOAuthServer().callback(req, res);
});
