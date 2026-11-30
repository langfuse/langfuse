import { Readable } from "node:stream";
import { describe, expect, it } from "vitest";
import { type StorageService } from "../../services/StorageService";
import { memoryKeyring, memoryKeyStore } from "./__tests__/memoryKeyring";
import { EncryptingStorageService } from "./encryptingStorageService";
import { DecryptionError } from "./errors";

const SENTINEL = "canary-7f3d9e";
const PREFIX = "events/";

/** The parts of a bucket the adapter uses: bytes and content types by key. */
function memoryBucket() {
  const objects = new Map<string, { bytes: Buffer; contentType?: string }>();
  const bucket = {
    objects,
    async uploadJson(path: string, body: unknown) {
      objects.set(path, {
        bytes: Buffer.from(JSON.stringify(body)),
        contentType: "application/json",
      });
    },
    async uploadFile(params: {
      fileName: string;
      fileType: string;
      data: unknown;
    }) {
      if (!(params.data instanceof Uint8Array)) {
        throw new TypeError("expected bytes from the adapter");
      }
      objects.set(params.fileName, {
        bytes: Buffer.from(params.data),
        contentType: params.fileType,
      });
    },
    async downloadBytes(path: string) {
      const object = objects.get(path);
      if (!object) throw new Error(`NoSuchKey ${path}`);
      return Uint8Array.from(object.bytes);
    },
  };
  return bucket;
}

function setup() {
  const bucket = memoryBucket();
  const keys = memoryKeyStore();
  const client = (
    options: Partial<{
      encryptWrites: boolean;
      rejectPlaintext: boolean;
      keyPrefix: string;
    }> = {},
  ) =>
    new EncryptingStorageService(bucket as unknown as StorageService, {
      keyPrefix: options.keyPrefix ?? PREFIX,
      encryptWrites: options.encryptWrites ?? true,
      rejectPlaintext: options.rejectPlaintext ?? false,
      // A fresh keyring per client, like separate web and worker pods.
      keyring: memoryKeyring(keys),
    });
  return { bucket, client };
}

describe("EncryptingStorageService", () => {
  it("stores only ciphertext and reads it back on another pod, also after the license lapsed", async () => {
    const { bucket, client } = setup();
    const writer = client();
    await writer.uploadJson(`${PREFIX}p1/trace/t1/e1.json`, [
      { body: { input: SENTINEL } },
    ]);
    await writer.uploadFile({
      fileName: `${PREFIX}events-dispatch/trace-transcript/h/p1/t1/1.json`,
      fileType: "application/json",
      data: Readable.from([JSON.stringify({ transcript: SENTINEL })]),
    });

    for (const object of bucket.objects.values()) {
      expect(object.contentType).toBe("application/octet-stream");
      expect(object.bytes.subarray(0, 4).toString()).toBe("LFE1");
      expect(object.bytes.includes(SENTINEL)).toBe(false);
    }

    // Writes no longer encrypted, e.g. the license lapsed: reads still decrypt.
    const reader = client({ encryptWrites: false });
    expect(
      JSON.parse(await reader.download(`${PREFIX}p1/trace/t1/e1.json`)),
    ).toEqual([{ body: { input: SENTINEL } }]);
    const transcript = await reader.downloadBytes(
      `${PREFIX}events-dispatch/trace-transcript/h/p1/t1/1.json`,
    );
    expect(Buffer.from(transcript).toString()).toContain(SENTINEL);
  });

  it("passes plaintext objects through unless plaintext is rejected", async () => {
    const { bucket, client } = setup();
    await client({ encryptWrites: false }).uploadJson(`${PREFIX}p1/a.json`, [
      { id: "ü" },
    ]);
    expect(bucket.objects.get(`${PREFIX}p1/a.json`)?.contentType).toBe(
      "application/json",
    );

    expect(await client().download(`${PREFIX}p1/a.json`)).toBe('[{"id":"ü"}]');
    await expect(
      client({ rejectPlaintext: true }).download(`${PREFIX}p1/a.json`),
    ).rejects.toThrow(DecryptionError);
  });

  it("binds each object to its key without the prefix", async () => {
    const { bucket, client } = setup();
    await client().uploadJson(`${PREFIX}p1/trace/t1/e1.json`, [{ a: 1 }]);
    const ciphertext = bucket.objects.get(`${PREFIX}p1/trace/t1/e1.json`)!;

    // Another project or entity: authentication fails.
    bucket.objects.set(`${PREFIX}p2/trace/t1/e1.json`, ciphertext);
    await expect(
      client().download(`${PREFIX}p2/trace/t1/e1.json`),
    ).rejects.toThrow(DecryptionError);

    // Same key under another bucket prefix: still decrypts.
    bucket.objects.set("other-prefix/p1/trace/t1/e1.json", ciphertext);
    expect(
      await client({ keyPrefix: "other-prefix/" }).download(
        "other-prefix/p1/trace/t1/e1.json",
      ),
    ).toBe('[{"a":1}]');
  });
});
