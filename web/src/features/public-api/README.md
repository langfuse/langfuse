## Caching Strategy of API Keys

### Cache Structure

`AuthenticatorCache` caches the resolved authorization context of each API key credential in Redis, keyed by `createAuthzContextCacheKey`: `authz:context:v3:basic:<hash>` for Basic auth and `authz:context:v3:bearer:<hash>` for Bearer auth. The hash is the salted SHA-256 of the presented secret, which matches `fastHashedSecretKey` in Postgres, so a key's cache entries can be found from its row. The self-hosted admin key is never cached. `LANGFUSE_CACHE_API_KEY_ENABLED` turns the cache on or off.

### Creation and updates of API keys

When creating a new API key, nothing happens in the cache. The API key is only created in the database. There are no functionalities in Langfuse to update API keys.

### Reading API keys

The authenticator reads the context from Redis first. On a miss, it resolves the key from Postgres and caches the result for `LANGFUSE_CACHE_API_KEY_TTL_SECONDS`, or until the key expires if that is sooner. Reads do not extend the TTL.

### Invalidation

Deleting a key, or changing the org or project state a context depends on, evicts the affected entries through `invalidateCachedApiKeys`, `invalidateCachedOrgApiKeys` and `invalidateCachedProjectApiKeys` from `@langfuse/shared/src/server`.
