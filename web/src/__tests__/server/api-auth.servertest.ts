import {
  createAuthzContextCacheKey,
  createOrgProjectAndApiKey,
  generateKeySet,
} from "@langfuse/shared/src/server";
import { type PrismaClient, prisma } from "@langfuse/shared/src/db";
import { env } from "@/src/env.mjs";
import { ApiAuthService } from "@/src/features/public-api/server/apiAuth";
import { Authenticator } from "@/src/features/apiKey/authenticator";
import { AuthenticatorCache } from "@/src/features/apiKey/authenticatorCache";
import { ContextResolver } from "@/src/features/auth/policy/contextResolver";
import { Verifier } from "@/src/features/apiKey/verifier";
import { v4 } from "uuid";
import {
  clearRedisKeysByPatternSafely,
  createRedisTestClient,
  ensureRedisReady,
  getRedisValue,
  type RedisTestClient,
} from "@/src/__tests__/server/redis-test-utils";

describe("API key cache invalidation and deletion", () => {
  type TestApiKeyFixture = {
    auth: string;
    publicKey: string;
    orgId: string;
    projectId: string;
  };

  let testApiKey: TestApiKeyFixture;
  let redis: RedisTestClient;
  const cacheKeyPrefix = `api-auth-test:${v4()}:`;

  const createRedisClient = (): RedisTestClient =>
    createRedisTestClient({
      maxRetriesPerRequest: null,
      keyPrefix: cacheKeyPrefix,
    });

  const clearContextCacheSafely = async (redisClient: RedisTestClient) => {
    await clearRedisKeysByPatternSafely(redisClient, "authz:context:*");
  };

  const authenticate = (redisClient: RedisTestClient) =>
    new Authenticator(
      new Verifier(),
      new ContextResolver(),
      new AuthenticatorCache(redisClient, env.SALT),
    ).authenticate({ headers: { authorization: testApiKey.auth } });

  /** cacheTestApiKey authenticates twice: the first call backfills the fast hash, the second caches the context under it. */
  const cacheTestApiKey = async () => {
    await authenticate(redis);
    expect((await authenticate(redis)).success).toBe(true);
    const apiKey = await prisma.apiKey.findUniqueOrThrow({
      where: { publicKey: testApiKey.publicKey },
    });
    expect(apiKey.fastHashedSecretKey).not.toBeNull();
    const redisKey = createAuthzContextCacheKey(
      "basic",
      apiKey.fastHashedSecretKey!,
    );
    expect(await getRedisValue(redis, redisKey)).not.toBeNull();
    return { apiKey, redisKey };
  };

  beforeAll(async () => {
    redis = createRedisClient();
    await ensureRedisReady(redis);
  }, 20_000);

  beforeEach(async () => {
    if (redis.status === "close" || redis.status === "end") {
      redis = createRedisClient();
    }
    await ensureRedisReady(redis);
    await clearContextCacheSafely(redis);
    const fixture = await createOrgProjectAndApiKey({ plan: "Hobby" });
    testApiKey = {
      auth: fixture.auth,
      publicKey: fixture.publicKey,
      orgId: fixture.orgId,
      projectId: fixture.projectId,
    };
  }, 20_000);

  afterEach(async () => {
    await clearContextCacheSafely(redis);
  }, 20_000);

  afterAll(() => {
    redis.disconnect();
  }, 20_000);

  it("should delete API keys from cache and db", async () => {
    const { apiKey, redisKey } = await cacheTestApiKey();

    await new ApiAuthService(prisma, redis).deleteApiKey(
      apiKey.id,
      apiKey.projectId!,
      "PROJECT",
    );

    expect(
      await prisma.apiKey.findUnique({ where: { id: apiKey.id } }),
    ).toBeNull();
    expect(await getRedisValue(redis, redisKey)).toBeNull();
  });

  it("should revoke a key even if a request re-caches it mid-deletion", async () => {
    const { apiKey, redisKey } = await cacheTestApiKey();
    await redis.del(redisKey);

    // Drives a request into the gap between the two steps of the deletion.
    // It misses the cache, still finds the row, and writes the context back
    // with a full TTL - so the eviction has to be the step that happens last.
    const racingPrisma = {
      apiKey: {
        findFirstOrThrow: () =>
          prisma.apiKey.findFirstOrThrow({ where: { id: apiKey.id } }),
        delete: async () => {
          await authenticate(redis);
          expect(await getRedisValue(redis, redisKey)).not.toBeNull();
          return prisma.apiKey.delete({ where: { id: apiKey.id } });
        },
      },
    } as unknown as PrismaClient;

    await new ApiAuthService(racingPrisma, redis).deleteApiKey(
      apiKey.id,
      apiKey.projectId!,
      "PROJECT",
    );

    expect(
      await prisma.apiKey.findUnique({ where: { id: apiKey.id } }),
    ).toBeNull();
    expect(await getRedisValue(redis, redisKey)).toBeNull();
    expect((await authenticate(redis)).success).toBe(false);
  });

  it("should invalidate organization API keys in redis", async () => {
    const { redisKey } = await cacheTestApiKey();

    await new ApiAuthService(prisma, redis).invalidateCachedOrgApiKeys(
      testApiKey.orgId,
    );

    expect(await getRedisValue(redis, redisKey)).toBeNull();
  });

  it("should invalidate project API keys in redis", async () => {
    const { redisKey } = await cacheTestApiKey();

    await new ApiAuthService(prisma, redis).invalidateCachedProjectApiKeys(
      testApiKey.projectId,
    );

    expect(await getRedisValue(redis, redisKey)).toBeNull();
  });

  describe("API key format", () => {
    it("generated public and secret keys never contain a colon (30 iterations)", async () => {
      // Keys are built as `pk-lf-<uuid>` / `sk-lf-<uuid>`.
      // UUIDs only use hex digits (0-9, a-f) and hyphens, so colons are
      // structurally impossible – but we assert it explicitly so any future
      // change to the generation logic gets caught before it can break
      // Basic-Auth header parsing (which splits on ':').
      for (let i = 0; i < 30; i++) {
        const { pk, sk } = await generateKeySet();
        expect(pk).not.toContain(":");
        expect(sk).not.toContain(":");
      }
    });
  });
});
