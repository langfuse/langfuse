import { type Redis } from "ioredis";
import { describe, expect, it, vi } from "vitest";

import { type ApiKey } from "@langfuse/shared/src/db";
import {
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
  isInAppAgentKey: false,
  projectId: "prj_1",
  orgId: "org_1",
  scope: "PROJECT",
  createdByUserId: "user_1",
  createdByApiKeyId: null,
  userId: null,
  ...over,
});

/** delSpy captures the flat set of keys handed to safeMultiDel across single- or multi-key deletes. */
function delSpy() {
  const del = vi.fn((_keys: string[]): Promise<number> => Promise.resolve(1));
  const redis = { del } as unknown as Redis;
  const deletedKeys = () => del.mock.calls.flatMap((c) => c[0]);
  return { redis, deletedKeys };
}

describe("invalidateCachedApiKeys clears every cached presentation", () => {
  it("deletes the basic and both bearer authz:context presentations per row", async () => {
    const { redis, deletedKeys } = delSpy();
    const key = apiKey({ fastHashedSecretKey: "fh1", publicKey: "pk-lf-1" });

    await invalidateCachedApiKeys([key], "test", redis);

    expect(deletedKeys()).toEqual([
      createAuthzContextCacheKey("basic", "fh1"),
      createAuthzContextCacheKey("bearer", "fh1"),
      createAuthzContextCacheKey("bearer", createShaHash("pk-lf-1", env.SALT!)),
    ]);
  });

  it("covers a public-key-only row that never got a fast hash", async () => {
    const { redis, deletedKeys } = delSpy();
    const key = apiKey({ fastHashedSecretKey: null, publicKey: "pk-lf-2" });

    await invalidateCachedApiKeys([key], "test", redis);

    expect(deletedKeys()).toEqual([
      createAuthzContextCacheKey("bearer", createShaHash("pk-lf-2", env.SALT!)),
    ]);
  });
});
