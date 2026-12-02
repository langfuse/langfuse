import { Keyring } from "../keyring";
import { type EncryptionKeyStore, type StoredEncryptionKey } from "../keyStore";
import { createEnvKeyProvider } from "../providers/envKey";

const TEST_ENCRYPTION_KEY = "ab".repeat(32);

type MemoryRow = StoredEncryptionKey & {
  status: "ACTIVE" | "DECRYPT_ONLY";
};

type MemoryKeyStore = EncryptionKeyStore & {
  /** By version. */
  rows: Map<number, MemoryRow>;
  /** Makes the next `findActive` fail, like a Postgres outage. */
  failNext: boolean;
};

/** Mirrors the Postgres store: one row per version, first insert wins. */
export function memoryKeyStore(): MemoryKeyStore {
  const rows = new Map<number, MemoryRow>();
  const newestFirst = () =>
    [...rows.values()].sort((a, b) => b.version - a.version);
  const store: MemoryKeyStore = {
    rows,
    failNext: false,
    async findActive() {
      if (store.failNext) {
        store.failNext = false;
        throw new Error("connection refused");
      }
      return newestFirst().find((row) => row.status === "ACTIVE") ?? null;
    },
    async findVersion(version) {
      return rows.get(version) ?? null;
    },
    async findLatestVersion() {
      return newestFirst()[0]?.version ?? null;
    },
    async insertIfAbsent(row) {
      if (!rows.has(row.version)) {
        rows.set(row.version, { ...row, status: "ACTIVE" });
      }
    },
  };
  return store;
}

/** A fresh keyring, as on another pod, over a shared store. */
export function memoryKeyring(
  store: EncryptionKeyStore,
  encryptionKey = TEST_ENCRYPTION_KEY,
): Keyring {
  return new Keyring({
    store,
    providers: [createEnvKeyProvider(encryptionKey)],
  });
}
