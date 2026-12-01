import { describe, expect, it } from "vitest";
import {
  memoryKeyring as keyringFor,
  memoryKeyStore as memoryStore,
} from "./__tests__/memoryKeyring";
import { DecryptionError, EncryptionKeyUnavailableError } from "./errors";
import { INSTANCE_SCOPE } from "./providers/types";
import { decryptValue, encryptInstanceValue } from "./values";

describe("Keyring", () => {
  it("creates one instance key that every pod shares, stored only wrapped", async () => {
    const store = memoryStore();
    const pods = [keyringFor(store), keyringFor(store), keyringFor(store)];

    const keys = await Promise.all(
      pods.map((pod) => pod.getActiveKey(INSTANCE_SCOPE)),
    );

    expect(store.rows.size).toBe(1);
    const [row] = store.rows.values();
    expect(row).toMatchObject({ version: 1, provider: "env", kekRef: "v1" });
    expect(Buffer.from(row.wrappedKey).includes(keys[0].key)).toBe(false);
    for (const key of keys) expect(key).toEqual(keys[0]);
  });

  it("decrypts on another pod and passes plaintext through", async () => {
    const store = memoryStore();
    const context = "project-a/trace/t/e.json";
    const envelope = await encryptInstanceValue(
      { plaintext: Buffer.from('{"a":1}'), context, compress: true },
      keyringFor(store),
    );

    const reader = keyringFor(store);
    expect(
      Buffer.from(await decryptValue({ value: envelope, context }, reader)),
    ).toEqual(Buffer.from('{"a":1}'));
    const plaintext = Buffer.from('{"b":2}');
    expect(await decryptValue({ value: plaintext, context }, reader)).toBe(
      plaintext,
    );
  });

  it("fails closed when ENCRYPTION_KEY changed or the key version is gone", async () => {
    const store = memoryStore();
    const context = "project-a/trace/t/e.json";
    const envelope = await encryptInstanceValue(
      { plaintext: Buffer.from("{}"), context, compress: false },
      keyringFor(store),
    );

    await expect(
      decryptValue(
        { value: envelope, context },
        keyringFor(store, "cd".repeat(32)),
      ),
    ).rejects.toThrow(EncryptionKeyUnavailableError);

    store.rows.clear();
    await expect(
      decryptValue({ value: envelope, context }, keyringFor(store)),
    ).rejects.toThrow(DecryptionError);
  });

  it("adds the next key version once the active one is retired, and still reads the old one", async () => {
    const store = memoryStore();
    const context = "project-a/trace/t/e.json";
    const written = await encryptInstanceValue(
      { plaintext: Buffer.from("old"), context, compress: false },
      keyringFor(store),
    );
    store.rows.get("instance/1")!.status = "DECRYPT_ONLY";

    const keyring = keyringFor(store);
    await expect(keyring.getActiveKey(INSTANCE_SCOPE)).resolves.toMatchObject({
      version: 2,
    });
    expect(
      Buffer.from(await decryptValue({ value: written, context }, keyring)),
    ).toEqual(Buffer.from("old"));
  });

  it("does not cache a failed key load", async () => {
    const store = memoryStore();
    const keyring = keyringFor(store);
    store.failNext = true;

    await expect(keyring.getActiveKey(INSTANCE_SCOPE)).rejects.toThrow(
      EncryptionKeyUnavailableError,
    );
    await expect(keyring.getActiveKey(INSTANCE_SCOPE)).resolves.toMatchObject({
      version: 1,
    });
  });
});
