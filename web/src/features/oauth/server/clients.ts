import { randomBytes, timingSafeEqual } from "crypto";

import { prisma, type OAuthClient } from "@langfuse/shared/src/db";
import { type ClientMetadata } from "oidc-provider";

import { hashOAuthCredential } from "./config";

const CLIENT_ID_PREFIX = "lf_oauth_";
const CLIENT_SECRET_PREFIX = "lf_oauth_secret_";

/** ALLOWED_SCOPES_METADATA is the client metadata listing the scopes a client may be granted. */
export const ALLOWED_SCOPES_METADATA = "langfuse_allowed_scopes";

export function clientSecretMatches(
  presented: string,
  storedHash: string,
): boolean {
  const presentedHash = Buffer.from(hashOAuthCredential(presented));
  const stored = Buffer.from(storedHash);
  return (
    presentedHash.length === stored.length &&
    timingSafeEqual(presentedHash, stored)
  );
}

type AdminClient = Pick<
  OAuthClient,
  "clientId" | "clientSecretHash" | "name" | "redirectUris" | "allowedScopes"
>;

/** toClientMetadata maps public clients to native PKCE clients and confidential ones to HTTP Basic web clients. */
export function toClientMetadata(client: AdminClient): ClientMetadata {
  const secretHash = client.clientSecretHash;
  return {
    client_id: client.clientId,
    client_name: client.name,
    redirect_uris: client.redirectUris,
    grant_types: ["authorization_code", "refresh_token"],
    response_types: ["code"],
    ...(secretHash !== null
      ? {
          application_type: "web",
          token_endpoint_auth_method: "client_secret_basic",
          client_secret: secretHash,
        }
      : { application_type: "native", token_endpoint_auth_method: "none" }),
    [ALLOWED_SCOPES_METADATA]: client.allowedScopes,
  };
}

/**
 * findAdminClientMetadata loads a client an admin registered. CIMD clients are
 * left out, so the provider always reads their metadata from the document.
 */
export async function findAdminClientMetadata(
  clientId: string,
): Promise<ClientMetadata | undefined> {
  const client = await prisma.oAuthClient.findFirst({
    where: { clientId, registration: "ADMIN" },
  });
  return client ? toClientMetadata(client) : undefined;
}

/** generateClientCredentials returns a new client ID and, for confidential clients, a secret shown only once. */
export function generateClientCredentials(confidential: boolean): {
  clientId: string;
  clientSecret: string | null;
} {
  return {
    clientId: `${CLIENT_ID_PREFIX}${randomBytes(16).toString("base64url")}`,
    clientSecret: confidential
      ? `${CLIENT_SECRET_PREFIX}${randomBytes(32).toString("base64url")}`
      : null,
  };
}
