import { createHmac, randomBytes, timingSafeEqual } from "crypto";

import { prisma, type OAuthApplication } from "@langfuse/shared/src/db";
import { type ClientMetadata } from "oidc-provider";

import { env } from "@/src/env.mjs";

const CLIENT_ID_PREFIX = "lf_oauth_";
const CLIENT_SECRET_PREFIX = "lf_oauth_secret_";

/** API_SCOPES_METADATA is the client metadata property that lists the Langfuse API scopes an application may request. */
export const API_SCOPES_METADATA = "langfuse_api_scopes";

/**
 * hashClientSecret derives the stored form of a client secret: an HMAC-SHA256
 * keyed with SALT, like API key hashes. Secrets are 256 random bits, so a fast
 * hash cannot be brute-forced and no slow password hash is needed.
 */
export function hashClientSecret(secret: string): string {
  return createHmac("sha256", env.SALT).update(secret).digest("hex");
}

/** clientSecretMatches compares a presented secret with a stored hash in constant time. */
export function clientSecretMatches(
  presented: string,
  storedHash: string,
): boolean {
  const presentedHash = Buffer.from(hashClientSecret(presented), "hex");
  const stored = Buffer.from(storedHash, "hex");
  return (
    presentedHash.length === stored.length &&
    timingSafeEqual(presentedHash, stored)
  );
}

/**
 * toClientMetadata describes an application to oidc-provider. Public
 * applications are native clients: no secret, loopback or app-scheme
 * redirects, PKCE. Confidential ones authenticate with HTTP Basic.
 */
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
