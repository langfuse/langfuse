import { randomUUID } from "node:crypto";
import { afterEach, describe, expect, it } from "vitest";
import { prisma } from "@langfuse/shared/src/db";
import { Keyring } from "@langfuse/shared/src/server/ee/encryption/keyring";
import { createPrismaEncryptionKeyStore } from "@langfuse/shared/src/server/ee/encryption/keyStore";
import { createEnvKeyProvider } from "@langfuse/shared/src/server/ee/encryption/providers/envKey";

describe("Postgres encryption key store", () => {
  // A random project scope keeps this test away from the instance key that
  // other test files may be using concurrently.
  const projectId = `encryption-key-store-${randomUUID()}`;

  afterEach(async () => {
    await prisma.encryptionKey.deleteMany({ where: { projectId } });
  });

  it("keeps one first key when pods create it concurrently", async () => {
    const podCount = 8;
    const store = createPrismaEncryptionKeyStore(prisma);
    // Hold every insert until all pods have seen an empty table, so each pod
    // really tries to insert its own first key.
    let arrived = 0;
    let releaseInserts!: () => void;
    const allArrived = new Promise<void>((resolve) => {
      releaseInserts = resolve;
    });
    const racingStore: typeof store = {
      ...store,
      async insertIfAbsent(scope, key) {
        if (++arrived === podCount) releaseInserts();
        await allArrived;
        return store.insertIfAbsent(scope, key);
      },
    };
    const scope = { type: "project" as const, projectId };
    const pods = Array.from(
      { length: podCount },
      () =>
        new Keyring({
          store: racingStore,
          providers: [createEnvKeyProvider("ab".repeat(32))],
        }),
    );

    const keys = await Promise.all(pods.map((pod) => pod.getActiveKey(scope)));

    const rows = await prisma.encryptionKey.findMany({ where: { projectId } });
    expect(arrived).toBe(podCount);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ scope: "PROJECT", version: 1 });
    for (const key of keys) expect(key).toEqual(keys[0]);
  });

  it("fails a key version the table cannot hold as a bad value, not an outage", async () => {
    const keyring = new Keyring({
      store: createPrismaEncryptionKeyStore(prisma),
      providers: [createEnvKeyProvider("ab".repeat(32))],
    });

    // LFE1 headers carry a uint32; encryption_keys.version is an INTEGER.
    await expect(
      keyring.getKey({ type: "project", projectId }, 2 ** 31),
    ).rejects.toMatchObject({ name: "DecryptionError" });
  });
});
