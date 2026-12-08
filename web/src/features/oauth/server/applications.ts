import { randomBytes, scrypt, timingSafeEqual } from "crypto";
import { promisify } from "util";

import { prisma, type OAuthApplication } from "@langfuse/shared/src/db";
import { type ClientMetadata } from "oidc-provider";

const CLIENT_ID_PREFIX = "lf_oauth_";
const CLIENT_SECRET_PREFIX = "lf_oauth_secret_";

/** API_SCOPES_METADATA is the client metadata property that lists the Langfuse API scopes an application may request. */
export const API_SCOPES_METADATA = "langfuse_api_scopes";

const scryptAsync = promisify(scrypt) as (
  password: string,
  salt: Buffer,
  keylen: number,
) => Promise<Buffer>;

const SECRET_HASH_SCHEME = "scrypt";
const SECRET_HASH_BYTES = 32;

/**
 * hashClientSecret derives the stored form of a client secret with scrypt and
 * a random salt, as `scrypt$<salt>$<hash>`. Secrets are only checked when an
 * application calls the token endpoint, so the slow hash stays off the API's
 * request path.
 */
export async function hashClientSecret(secret: string): Promise<string> {
  const salt = randomBytes(16);
  const hash = await scryptAsync(secret, salt, SECRET_HASH_BYTES);
  return [
    SECRET_HASH_SCHEME,
    salt.toString("base64url"),
    hash.toString("base64url"),
  ].join("$");
}

/** clientSecretMatches checks a presented secret against a stored hash in constant time. */
export async function clientSecretMatches(
  presented: string,
  storedHash: string,
): Promise<boolean> {
  const [scheme, salt, hash] = storedHash.split("$");
  if (scheme !== SECRET_HASH_SCHEME || !salt || !hash) return false;
  const expected = Buffer.from(hash, "base64url");
  const actual = await scryptAsync(
    presented,
    Buffer.from(salt, "base64url"),
    expected.length,
  );
  return timingSafeEqual(actual, expected);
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
