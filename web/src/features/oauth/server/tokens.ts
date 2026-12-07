import { createHash, randomBytes, timingSafeEqual } from "crypto";

export const ACCESS_TOKEN_PREFIX = "lf_oat_";
export const REFRESH_TOKEN_PREFIX = "lf_ort_";
export const AUTHORIZATION_CODE_PREFIX = "lf_oac_";
const CLIENT_ID_PREFIX = "lf_oc_";

const PKCE_VERIFIER_PATTERN = /^[A-Za-z0-9\-._~]{43,128}$/;
export const PKCE_S256_CHALLENGE_PATTERN = /^[A-Za-z0-9_-]{43}$/;

/** generateSecret returns a prefixed, 256-bit random value. */
export function generateSecret(prefix: string): string {
  return `${prefix}${randomBytes(32).toString("base64url")}`;
}

export function generateClientId(): string {
  return `${CLIENT_ID_PREFIX}${randomBytes(16).toString("base64url")}`;
}

/** hashSecret is the lookup key stored for a token or code; the values are random, so no salt is needed. */
export function hashSecret(secret: string): string {
  return createHash("sha256").update(secret).digest("hex");
}

/** verifyPkceS256 checks a code verifier against its S256 challenge (RFC 7636). */
export function verifyPkceS256(verifier: string, challenge: string): boolean {
  if (!PKCE_VERIFIER_PATTERN.test(verifier)) return false;
  const computed = Buffer.from(
    createHash("sha256").update(verifier).digest("base64url"),
  );
  const expected = Buffer.from(challenge);
  return (
    computed.length === expected.length && timingSafeEqual(computed, expected)
  );
}

/** isAccessTokenHeader reports whether an Authorization header carries an OAuth access token. */
export function isAccessTokenHeader(header: string | undefined): boolean {
  return (
    typeof header === "string" &&
    header.startsWith(`Bearer ${ACCESS_TOKEN_PREFIX}`)
  );
}
