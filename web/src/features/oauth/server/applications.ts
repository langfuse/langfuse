import { pbkdf2, randomBytes, timingSafeEqual } from "crypto";
import { promisify } from "util";

import { prisma, type OAuthApplication } from "@langfuse/shared/src/db";
import { type ClientMetadata } from "oidc-provider";

const CLIENT_ID_PREFIX = "lf_oauth_";
const CLIENT_SECRET_PREFIX = "lf_oauth_secret_";

/** API_SCOPES_METADATA is the client metadata listing the API scopes an application may request. */
export const API_SCOPES_METADATA = "langfuse_api_scopes";

const pbkdf2Async = promisify(pbkdf2);

// PBKDF2 is FIPS-approved. Secrets are only checked at the token endpoint, so
// the slow hash stays off API requests.
const SECRET_HASH_SCHEME = "pbkdf2-sha256";
const SECRET_HASH_ITERATIONS = 210_000;
const SECRET_HASH_BYTES = 32;

function deriveSecretHash(secret: string, salt: Buffer, iterations: number) {
  return pbkdf2Async(secret, salt, iterations, SECRET_HASH_BYTES, "sha256");
}

export async function hashClientSecret(secret: string): Promise<string> {
  const salt = randomBytes(16);
  const hash = await deriveSecretHash(secret, salt, SECRET_HASH_ITERATIONS);
  return [
    SECRET_HASH_SCHEME,
    SECRET_HASH_ITERATIONS,
    salt.toString("base64url"),
    hash.toString("base64url"),
  ].join("$");
}

export async function clientSecretMatches(
  presented: string,
  storedHash: string,
): Promise<boolean> {
  const [scheme, iterations, salt, hash] = storedHash.split("$");
  if (scheme !== SECRET_HASH_SCHEME || !iterations || !salt || !hash) {
    return false;
  }
  const actual = await deriveSecretHash(
    presented,
    Buffer.from(salt, "base64url"),
    Number(iterations),
  );
  return timingSafeEqual(actual, Buffer.from(hash, "base64url"));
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
