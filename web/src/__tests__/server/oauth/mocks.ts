import type { Session } from "next-auth";

/*
 * Imported only from vi.mock factories, so this module must not import the
 * modules those factories replace.
 */

let session: Session | null = null;

/** setSession makes the Langfuse session every route sees; null is signed out. */
export function setSession(next: Session | null): void {
  session = next;
}

/** authModule replaces @/src/server/auth so routes see the session the test set. */
export const authModule = {
  getServerAuthSession: async () => session,
};

/**
 * withOAuthServerEnv turns on the authorization server and the gateway, with
 * no gateway cache, so revocation and role changes show at once. The issuer is
 * https, as in production: metadata documents must be https, so only then can
 * a document sit on the issuer's own origin.
 */
export function withOAuthServerEnv<T extends { env: object }>(actual: T): T {
  return {
    ...actual,
    env: {
      ...actual.env,
      NEXTAUTH_URL: "https://langfuse.example",
      LANGFUSE_OAUTH_SERVER_ENABLED: "true",
      LANGFUSE_AI_GATEWAY_DEPLOYED: "true",
      LANGFUSE_AI_GATEWAY_ENABLED: "true",
      LANGFUSE_AI_GATEWAY_CACHE_RESOLVE_ENABLED: "false",
    },
  };
}
