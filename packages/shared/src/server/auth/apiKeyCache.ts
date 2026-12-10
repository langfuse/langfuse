/** apiKeyCacheInvalidated marks a credential or gateway resolve cache entry that was just invalidated */
export const apiKeyCacheInvalidated = "api-key-invalidated";

/** AUTHZ_CONTEXT_CACHE_KEY_PREFIX namespaces the API-key authorization context cache. */
export const AUTHZ_CONTEXT_CACHE_KEY_PREFIX = "authz:context:";

/** createAuthzContextCacheKey isolates credential presentations by schema version. */
export const createAuthzContextCacheKey = (
  kind: "basic" | "bearer",
  hash: string,
) => `${AUTHZ_CONTEXT_CACHE_KEY_PREFIX}v3:${kind}:${hash}`;

export const AUTHZ_CONTEXT_CACHE_PATTERN = `${AUTHZ_CONTEXT_CACHE_KEY_PREFIX}*`;

/** createGatewayResolveContextCacheKey is the gateway resolve cache key of a secret key hash for one API format */
export const createGatewayResolveContextCacheKey = (
  apiFormat: string,
  hash: string,
) => `ai-gateway:resolve:context:${apiFormat}:${hash}`;
