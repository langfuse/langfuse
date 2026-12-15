import { type Redis } from "ioredis";
import { describe, expect, it, vi } from "vitest";

import { type ApiKey } from "@langfuse/shared/src/db";
import {
  apiKeyCacheInvalidated,
  createShaHash,
  createAuthzContextCacheKey,
  invalidateCachedApiKeys,
} from "@langfuse/shared/src/server";

import { env } from "@/src/env.mjs";

const apiKey = (over: Partial<ApiKey> = {}): ApiKey => ({
  id: "key_p",
  createdAt: new Date(0),
  note: null,
  publicKey: "pk-lf-1",
  hashedSecretKey: "hsk",
  fastHashedSecretKey: "fh1",
  displaySecretKey: "sk-...abc",
  lastUsedAt: null,
  expiresAt: null,
  disabledAt: null,
  isInAppAgentKey: false,
  projectId: "prj_1",
  orgId: "org_1",
  scope: "PROJECT",
  createdByUserId: "user_1",
  createdByApiKeyId: null,
  userId: null,
  ...over,
});

/** markerSpy captures the keys overwritten with the invalidated marker */
function markerSpy() {
  const set = vi.fn((_key: string, _value: string): Promise<"OK"> =>
    Promise.resolve("OK"),
  );
  const redis = { set } as unknown as Redis;
  const invalidatedKeys = () =>
    set.mock.calls
      .filter(([, value]) => value === JSON.stringify(apiKeyCacheInvalidated))
      .map(([key]) => key);
  return { redis, invalidatedKeys };
}

describe("invalidateCachedApiKeys invalidates every cached presentation", () => {
  it("invalidates the basic and both bearer authz:context presentations per row", async () => {
    const { redis, invalidatedKeys } = markerSpy();
    const key = apiKey({ fastHashedSecretKey: "fh1", publicKey: "pk-lf-1" });

    await invalidateCachedApiKeys([key], redis);

    const keys = invalidatedKeys();
    expect(keys).toContain(createAuthzContextCacheKey("basic", "fh1"));
    expect(keys).toContain(createAuthzContextCacheKey("bearer", "fh1"));
    expect(keys).toContain(
      createAuthzContextCacheKey("bearer", createShaHash("pk-lf-1", env.SALT!)),
    );
  });

  it("deletes, then marks again, the entries a full Redis refuses to mark invalidated", async () => {
    const refusedKeys = new Set<string>();
    const markedKeys: string[] = [];
    const del = vi.fn((..._keys: unknown[]) => Promise.resolve(1));
    const set = vi.fn((key: string) => {
      if (!refusedKeys.has(key)) {
        refusedKeys.add(key);
        return Promise.reject(
          new Error("OOM command not allowed when used memory > 'maxmemory'."),
        );
      }
      markedKeys.push(key);
      return Promise.resolve("OK");
    });
    const redis = { set, del } as unknown as Redis;

    await invalidateCachedApiKeys([apiKey()], redis);

    const deletedKeys = del.mock.calls.flat(2);
    expect(deletedKeys).toContain(createAuthzContextCacheKey("basic", "fh1"));
    expect(deletedKeys).toContain(createAuthzContextCacheKey("bearer", "fh1"));
    expect(markedKeys).toContain(createAuthzContextCacheKey("basic", "fh1"));
    expect(markedKeys).toContain(createAuthzContextCacheKey("bearer", "fh1"));
  });

  it("covers a public-key-only row that never got a fast hash", async () => {
    const { redis, invalidatedKeys } = markerSpy();
    const key = apiKey({ fastHashedSecretKey: null, publicKey: "pk-lf-2" });

    await invalidateCachedApiKeys([key], redis);

    expect(invalidatedKeys()).toEqual([
      createAuthzContextCacheKey("bearer", createShaHash("pk-lf-2", env.SALT!)),
    ]);
  });
});
