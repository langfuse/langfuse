import { randomUUID } from "node:crypto";
import { afterAll, describe, expect, it, vi } from "vitest";
import { env } from "@langfuse/shared/src/env";
import {
  createEventUploadStorageService,
  StorageServiceFactory,
  storageKeys,
} from "@langfuse/shared/src/server";

// Before shared parses its env; each test file runs in its own process.
vi.hoisted(() => {
  process.env.LANGFUSE_S3_EVENT_UPLOAD_ENCRYPTION_ENABLED = "true";
});

describe("event bucket encryption", () => {
  const written: string[] = [];
  // Reads the bucket directly, as a storage admin would.
  const raw = StorageServiceFactory.getInstance({
    bucketName: env.LANGFUSE_S3_EVENT_UPLOAD_BUCKET,
    credentials: storageKeys(
      env.LANGFUSE_S3_EVENT_UPLOAD_ACCESS_KEY_ID,
      env.LANGFUSE_S3_EVENT_UPLOAD_SECRET_ACCESS_KEY,
    ),
    endpoint: env.LANGFUSE_S3_EVENT_UPLOAD_ENDPOINT,
    region: env.LANGFUSE_S3_EVENT_UPLOAD_REGION,
    forcePathStyle: env.LANGFUSE_S3_EVENT_UPLOAD_FORCE_PATH_STYLE === "true",
    awsSse: undefined,
    awsSseKmsKeyId: undefined,
  });

  afterAll(async () => {
    await raw.deleteFiles(written);
  });

  it("writes ciphertext through the event-bucket factory and reads it back", async () => {
    const sentinel = `canary-${randomUUID()}`;
    const key = `${env.LANGFUSE_S3_EVENT_UPLOAD_PREFIX}project-${randomUUID()}/trace/t1/e1.json`;
    written.push(key);
    const storage = createEventUploadStorageService(
      env.LANGFUSE_S3_EVENT_UPLOAD_BUCKET,
    );

    await storage.uploadJson(key, [{ body: { input: sentinel } }]);

    const stored = Buffer.from(await raw.downloadBytes(key));
    expect(stored.subarray(0, 4).toString()).toBe("LFE1");
    expect(stored.includes(sentinel)).toBe(false);
    expect(JSON.parse(await storage.download(key))).toEqual([
      { body: { input: sentinel } },
    ]);
  });
});
