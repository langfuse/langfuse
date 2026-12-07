import { z } from "zod";

import { prisma } from "@langfuse/shared/src/db";

import { OAuthError } from "./errors";
import { isRegistrableRedirectUri } from "./redirectUris";
import { generateClientId } from "./tokens";

const SUPPORTED_GRANT_TYPES = ["authorization_code", "refresh_token"];

const RegistrationRequestSchema = z.object({
  redirect_uris: z.array(z.string().max(2000)).min(1).max(10),
  client_name: z.string().trim().max(200).optional(),
  grant_types: z.array(z.string()).optional(),
  response_types: z.array(z.string()).optional(),
  token_endpoint_auth_method: z.string().optional(),
});

/**
 * registerClient registers a public client (RFC 7591). Every client
 * authenticates with PKCE and no secret, so a requested secret-based
 * `token_endpoint_auth_method` is replaced with `none` in the response.
 */
export async function registerClient(body: unknown) {
  const parsed = RegistrationRequestSchema.safeParse(body);
  if (!parsed.success) {
    throw new OAuthError(
      "invalid_client_metadata",
      parsed.error.issues[0]?.message ?? "Invalid client metadata",
    );
  }
  const request = parsed.data;

  const unsupportedGrant = request.grant_types?.find(
    (grantType) => !SUPPORTED_GRANT_TYPES.includes(grantType),
  );
  if (unsupportedGrant) {
    throw new OAuthError(
      "invalid_client_metadata",
      `Unsupported grant type: ${unsupportedGrant}`,
    );
  }
  if (request.response_types?.some((type) => type !== "code")) {
    throw new OAuthError(
      "invalid_client_metadata",
      "Only the code response type is supported",
    );
  }

  const rejected = request.redirect_uris.find(
    (uri) => !isRegistrableRedirectUri(uri),
  );
  if (rejected) {
    throw new OAuthError(
      "invalid_redirect_uri",
      `Redirect URI is not allowed: ${rejected}. Use a loopback, private-use scheme, or supported hosted client callback.`,
    );
  }

  const client = await prisma.oAuthClient.create({
    data: {
      clientId: generateClientId(),
      clientName: request.client_name || "Unnamed MCP client",
      redirectUris: request.redirect_uris,
    },
  });

  return {
    client_id: client.clientId,
    client_id_issued_at: Math.floor(client.createdAt.getTime() / 1000),
    client_name: client.clientName,
    redirect_uris: client.redirectUris,
    grant_types: SUPPORTED_GRANT_TYPES,
    response_types: ["code"],
    token_endpoint_auth_method: "none",
  };
}
