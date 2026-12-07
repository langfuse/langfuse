import { z } from "zod";

import { type OAuthClient, prisma } from "@langfuse/shared/src/db";

import { getIssuer, getMcpResourceUrl, OAUTH_SCOPES } from "./config";
import { OAuthError, UnsafeAuthorizationRequestError } from "./errors";
import { matchesRegisteredRedirectUri } from "./redirectUris";
import { PKCE_S256_CHALLENGE_PATTERN } from "./tokens";

const optionalParam = z.string().max(2000).optional();

/** AuthorizationRequestSchema is the query of an authorize request, as the consent page passes it back. */
export const AuthorizationRequestSchema = z.object({
  response_type: optionalParam,
  client_id: optionalParam,
  redirect_uri: optionalParam,
  code_challenge: optionalParam,
  code_challenge_method: optionalParam,
  state: optionalParam,
  scope: optionalParam,
  resource: optionalParam,
});

export type AuthorizationRequest = z.infer<typeof AuthorizationRequestSchema>;

/** ValidatedAuthorizationRequest is an authorize request whose client, redirect, PKCE and resource all check out. */
export type ValidatedAuthorizationRequest = {
  client: OAuthClient;
  redirectUri: string;
  codeChallenge: string;
  state: string | undefined;
  scope: string;
  resource: string;
};

/** parseAuthorizationRequest reads the authorize parameters from a query object, keeping the first of repeated values. */
export function parseAuthorizationRequest(
  query: Record<string, string | string[] | undefined>,
): AuthorizationRequest {
  const first = (value: string | string[] | undefined) =>
    Array.isArray(value) ? value[0] : value;
  return AuthorizationRequestSchema.parse({
    response_type: first(query.response_type),
    client_id: first(query.client_id),
    redirect_uri: first(query.redirect_uri),
    code_challenge: first(query.code_challenge),
    code_challenge_method: first(query.code_challenge_method),
    state: first(query.state),
    scope: first(query.scope),
    resource: first(query.resource),
  });
}

/**
 * validateAuthorizationRequest checks the client and redirect URI first and
 * throws `UnsafeAuthorizationRequestError` when either fails, since the error
 * must not reach an unverified redirect URI. Later failures throw `OAuthError`,
 * which callers send back to the client's redirect URI.
 */
export async function validateAuthorizationRequest(
  request: AuthorizationRequest,
): Promise<ValidatedAuthorizationRequest> {
  if (!request.client_id) {
    throw new UnsafeAuthorizationRequestError("Missing client_id");
  }
  const client = await prisma.oAuthClient.findUnique({
    where: { clientId: request.client_id },
  });
  if (!client) {
    throw new UnsafeAuthorizationRequestError("Unknown client");
  }

  const redirectUri = request.redirect_uri;
  if (
    !redirectUri ||
    !client.redirectUris.some((registered) =>
      matchesRegisteredRedirectUri(redirectUri, registered),
    )
  ) {
    throw new UnsafeAuthorizationRequestError(
      "The redirect URI is not registered for this client",
    );
  }

  if (request.response_type !== "code") {
    throw new OAuthError(
      "unsupported_response_type",
      "Only the code response type is supported",
    );
  }
  if (
    request.code_challenge_method !== "S256" ||
    !request.code_challenge ||
    !PKCE_S256_CHALLENGE_PATTERN.test(request.code_challenge)
  ) {
    throw new OAuthError(
      "invalid_request",
      "PKCE with code_challenge_method=S256 is required",
    );
  }

  const mcpResource = getMcpResourceUrl();
  if (request.resource && !isSameResource(request.resource, mcpResource)) {
    throw new OAuthError(
      "invalid_target",
      `Unknown resource. Supported resource: ${mcpResource}`,
    );
  }

  return {
    client,
    redirectUri,
    codeChallenge: request.code_challenge,
    state: request.state,
    scope: OAUTH_SCOPES.join(" "),
    resource: mcpResource,
  };
}

/** isSameResource compares resource indicators by origin and path. */
export function isSameResource(a: string, b: string): boolean {
  return canonicalResource(a) === canonicalResource(b);
}

/** canonicalResource drops the query, which carries per-request selections such as `projectId`, and any trailing slash. */
function canonicalResource(resource: string): string {
  try {
    const url = new URL(resource);
    return `${url.origin}${url.pathname.replace(/\/$/, "")}`;
  } catch {
    return resource;
  }
}

/** buildRedirectUrl appends the authorization response to the client's redirect URI, including `iss` (RFC 9207). */
export function buildRedirectUrl(
  redirectUri: string,
  params: Record<string, string | undefined>,
): string {
  const url = new URL(redirectUri);
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined) url.searchParams.set(key, value);
  }
  url.searchParams.set("iss", getIssuer());
  return url.toString();
}

/** errorRedirectUrl sends an OAuth error to a verified redirect URI. */
export function errorRedirectUrl(
  redirectUri: string,
  error: OAuthError,
  state: string | undefined,
): string {
  return buildRedirectUrl(redirectUri, {
    error: error.error,
    error_description: error.description,
    state,
  });
}
