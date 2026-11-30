import { describe, expect, it } from "vitest";
import { DecryptionError, EncryptionKeyUnavailableError } from "./errors";
import { Keyring } from "./keyring";
import { type EncryptionKeyStore, type StoredEncryptionKey } from "./keyStore";
import { createEnvKeyProvider } from "./providers/envKey";
import { INSTANCE_SCOPE, scopeLabel } from "./providers/types";
import { decryptValue, encryptInstanceValue } from "./values";

const ENCRYPTION_KEY = "ab".repeat(32);

/** Mirrors the Postgres store: one row per scope and version, first insert wins. */
function memoryStore(): EncryptionKeyStore & {
  rows: Map<string, StoredEncryptionKey>;
  failNext?: boolean;
} {
  const rows = new Map<string, StoredEncryptionKey>();
  const store = {
    rows,
    failNext: false as boolean | undefined,
    async findActive(scope) {
      if (store.failNext) {
        store.failNext = false;
        throw new Error("connection refused");
      }
      const versions = [...rows.entries()]
        .filter(([key]) => key.startsWith(`${scopeLabel(scope)}/`))
        .map(([, row]) => row)
        .sort((a, b) => b.version - a.version);
      return versions[0] ?? null;
    },
    async findVersion(scope, version) {
      return rows.get(`${scopeLabel(scope)}/${version}`) ?? null;
    },
    async insertIfAbsent(scope, key) {
      const rowKey = `${scopeLabel(scope)}/${key.version}`;
      if (!rows.has(rowKey)) rows.set(rowKey, key);
    },
  } satisfies EncryptionKeyStore & { rows: unknown; failNext?: boolean };
  return store;
}

const keyringFor = (
  store: EncryptionKeyStore,
  encryptionKey = ENCRYPTION_KEY,
) => new Keyring({ store, providers: [createEnvKeyProvider(encryptionKey)] });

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
