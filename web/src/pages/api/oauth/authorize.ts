import { type NextApiRequest, type NextApiResponse } from "next";

import { env } from "@/src/env.mjs";
import {
  errorRedirectUrl,
  parseAuthorizationRequest,
  validateAuthorizationRequest,
} from "@/src/features/oauth/server/authorizationRequest";
import { isOAuthServerEnabled } from "@/src/features/oauth/server/config";
import {
  OAuthError,
  UnsafeAuthorizationRequestError,
} from "@/src/features/oauth/server/errors";

/**
 * Authorization endpoint. Validates the request, then hands it to the consent
 * page, which signs the user in first if needed. Errors about the client or
 * redirect URI are shown here; later errors go back to the client.
 */
export default async function handler(
  req: NextApiRequest,
  res: NextApiResponse,
) {
  if (!isOAuthServerEnabled()) {
    res.status(404).json({ error: "not_found" });
    return;
  }
  if (req.method !== "GET") {
    res.setHeader("Allow", "GET");
    res.status(405).end("Method Not Allowed");
    return;
  }

  let request;
  try {
    request = parseAuthorizationRequest(req.query);
  } catch {
    renderError(res, "The authorization request is malformed.");
    return;
  }

  try {
    await validateAuthorizationRequest(request);
  } catch (error) {
    if (error instanceof UnsafeAuthorizationRequestError) {
      renderError(res, error.message);
      return;
    }
    if (error instanceof OAuthError && request.redirect_uri) {
      res.redirect(
        302,
        errorRedirectUrl(request.redirect_uri, error, request.state),
      );
      return;
    }
    throw error;
  }

  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(request)) {
    if (value !== undefined) query.set(key, value);
  }
  res.redirect(
    302,
    `${env.NEXT_PUBLIC_BASE_PATH ?? ""}/oauth/consent?${query.toString()}`,
  );
}

function renderError(res: NextApiResponse, message: string) {
  res.setHeader("Content-Type", "text/html; charset=utf-8");
  res.setHeader("Cache-Control", "no-store");
  res
    .status(400)
    .send(
      `<!doctype html><html><head><title>Authorization error</title></head><body style="font-family:sans-serif;max-width:40rem;margin:4rem auto;padding:0 1rem"><h1>Authorization error</h1><p>${escapeHtml(message)}</p><p>Return to the application and try connecting again.</p></body></html>`,
    );
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}
