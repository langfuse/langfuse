import { Keyring } from "../keyring";
import { type EncryptionKeyStore, type StoredEncryptionKey } from "../keyStore";
import { createEnvKeyProvider } from "../providers/envKey";
import { scopeLabel } from "../providers/types";

const TEST_ENCRYPTION_KEY = "ab".repeat(32);

type MemoryRow = StoredEncryptionKey & {
  status: "ACTIVE" | "DECRYPT_ONLY";
};

type MemoryKeyStore = EncryptionKeyStore & {
  /** By `<scope label>/<version>`, e.g. `instance/1`. */
  rows: Map<string, MemoryRow>;
  /** Makes the next `findActive` fail, like a Postgres outage. */
  failNext: boolean;
};

/** Mirrors the Postgres store: one row per scope and version, first insert wins. */
export function memoryKeyStore(): MemoryKeyStore {
  const rows = new Map<string, MemoryRow>();
  const scopeRows = (label: string) =>
    [...rows.entries()]
      .filter(([key]) => key.startsWith(`${label}/`))
      .map(([, row]) => row)
      .sort((a, b) => b.version - a.version);
  const store: MemoryKeyStore = {
    rows,
    failNext: false,
    async findActive(scope) {
      if (store.failNext) {
        store.failNext = false;
        throw new Error("connection refused");
      }
      return (
        scopeRows(scopeLabel(scope)).find((row) => row.status === "ACTIVE") ??
        null
      );
    },
    async findVersion(scope, version) {
      return rows.get(`${scopeLabel(scope)}/${version}`) ?? null;
    },
    async findLatestVersion(scope) {
      return scopeRows(scopeLabel(scope))[0]?.version ?? null;
    },
    async insertIfAbsent(scope, key) {
      const rowKey = `${scopeLabel(scope)}/${key.version}`;
      if (!rows.has(rowKey)) rows.set(rowKey, { ...key, status: "ACTIVE" });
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
