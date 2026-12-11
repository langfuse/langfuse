import { randomBytes, timingSafeEqual } from "crypto";

import { prisma, type OAuthApplication } from "@langfuse/shared/src/db";
import { createShaHash } from "@langfuse/shared/src/server/auth/apiKeys";
import { type ClientMetadata } from "oidc-provider";

import { env } from "@/src/env.mjs";

const CLIENT_ID_PREFIX = "lf_oauth_";
const CLIENT_SECRET_PREFIX = "lf_oauth_secret_";

/** API_SCOPES_METADATA is the client metadata listing the API scopes an application may request. */
export const API_SCOPES_METADATA = "langfuse_api_scopes";

// Secrets are 256 random bits, so a salted SHA-256 (FIPS-approved, as for API
// keys) cannot be brute-forced, and an unauthenticated token request costs no
// slow key derivation.
const SECRET_HASH_SCHEME = "sha256";

export async function hashClientSecret(secret: string): Promise<string> {
  return `${SECRET_HASH_SCHEME}$${createShaHash(secret, env.SALT)}`;
}

export async function clientSecretMatches(
  presented: string,
  storedHash: string,
): Promise<boolean> {
  const expected = Buffer.from(await hashClientSecret(presented));
  const stored = Buffer.from(storedHash);
  return expected.length === stored.length && timingSafeEqual(expected, stored);
}

/** toClientMetadata maps public applications to native PKCE clients and confidential ones to HTTP Basic web clients. */
export function toClientMetadata(
  application: Pick<
    OAuthApplication,
    "clientId" | "clientSecretHash" | "name" | "redirectUris" | "scopes"
  >,
): ClientMetadata {
  const secretHash = application.clientSecretHash;
  return {
    client_id: application.clientId,
    client_name: application.name,
    redirect_uris: application.redirectUris,
    grant_types: ["authorization_code", "refresh_token"],
    response_types: ["code"],
    ...(secretHash !== null
      ? {
          application_type: "web",
          token_endpoint_auth_method: "client_secret_basic",
          client_secret: secretHash,
        }
      : { application_type: "native", token_endpoint_auth_method: "none" }),
    [API_SCOPES_METADATA]: application.scopes,
  };
}

export async function findOAuthApplicationMetadata(
  clientId: string,
): Promise<ClientMetadata | undefined> {
  const application = await prisma.oAuthApplication.findUnique({
    where: { clientId },
  });
  return application ? toClientMetadata(application) : undefined;
}

/** generateOAuthApplicationCredentials returns a new client ID and, for confidential applications, a secret shown only once. */
export function generateOAuthApplicationCredentials(confidential: boolean): {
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
