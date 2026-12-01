import { randomBytes } from "node:crypto";
import { DecryptionError, EncryptionKeyUnavailableError } from "./errors";
import { type EncryptionKeyStore, type StoredEncryptionKey } from "./keyStore";
import { type KeyProvider } from "./providers/types";

const DATA_KEY_BYTES = 32;
const DEFAULT_CACHE_TTL_MS = 15 * 60 * 1000;
// encryption_keys.version is a Postgres INTEGER; LFE1 headers allow any uint32.
const MAX_STORED_KEY_VERSION = 2_147_483_647;

export type DataKey = { version: number; key: Buffer };

type CacheEntry = { expiresAt: number; value: Promise<DataKey> };

/**
 * Finds the instance data key and keeps unwrapped keys only in process memory,
 * for `cacheTtlMs`. The first key is created on first use; when pods race, the
 * unique index keeps one row and every pod reads that row.
 *
 * Fails closed: any problem loading a key throws, so callers never fall back
 * to plaintext.
 */
export class Keyring {
  private readonly store: EncryptionKeyStore;
  private readonly providers: readonly KeyProvider[];
  private readonly cacheTtlMs: number;
  private readonly now: () => number;
  /** Unwrapped keys by `active` or `v<version>`. */
  private readonly cache = new Map<string, CacheEntry>();

  /**
   * @param providers - The first provider wraps new keys; all of them can
   *   unwrap the keys they wrapped earlier.
   */
  constructor(params: {
    store: EncryptionKeyStore;
    providers: readonly KeyProvider[];
    cacheTtlMs?: number;
    now?: () => number;
  }) {
    if (params.providers.length === 0) {
      throw new Error("Keyring needs at least one key provider");
    }
    this.store = params.store;
    this.providers = params.providers;
    this.cacheTtlMs = params.cacheTtlMs ?? DEFAULT_CACHE_TTL_MS;
    this.now = params.now ?? Date.now;
  }

  /** The key new values are encrypted with. */
  getActiveKey(): Promise<DataKey> {
    return this.cached("active", () => this.loadActiveKey());
  }

  /** The key a stored value names by version, active or decrypt-only. */
  async getKey(version: number): Promise<Buffer> {
    // The version comes from an unauthenticated header. One the table cannot
    // hold is a bad value, not a store outage.
    if (
      !Number.isInteger(version) ||
      version < 1 ||
      version > MAX_STORED_KEY_VERSION
    ) {
      throw new DecryptionError(`No data key v${version} can exist`);
    }
    const dataKey = await this.cached(`v${version}`, async () => {
      const stored = await this.query(() => this.store.findVersion(version));
      if (!stored) {
        throw new DecryptionError(`No data key v${version} exists`);
      }
      return this.unwrap(stored);
    });
    return dataKey.key;
  }

  private async loadActiveKey(): Promise<DataKey> {
    const stored =
      (await this.query(() => this.store.findActive())) ??
      (await this.createActiveKey());
    const dataKey = await this.unwrap(stored);
    this.cache.set(`v${stored.version}`, {
      expiresAt: this.now() + this.cacheTtlMs,
      value: Promise.resolve(dataKey),
    });
    return dataKey;
  }

  /**
   * Adds the next key version, after any decrypt-only ones, and reads the
   * active key back: another pod may have inserted first, and its key is the
   * one every pod must use.
   */
  private async createActiveKey(): Promise<StoredEncryptionKey> {
    const latest = await this.query(() => this.store.findLatestVersion());
    const version = (latest ?? 0) + 1;
    const provider = this.providers[0];
    const wrappedKey = await provider.wrap(randomBytes(DATA_KEY_BYTES), {
      version,
    });
    await this.query(() =>
      this.store.insertIfAbsent({
        version,
        wrappedKey,
        provider: provider.id,
        kekRef: provider.kekRef,
      }),
    );
    const stored = await this.query(() => this.store.findActive());
    if (!stored) {
      throw new EncryptionKeyUnavailableError(
        `Created the data key v${version}, but cannot read it back`,
      );
    }
    return stored;
  }

  private async unwrap(stored: StoredEncryptionKey): Promise<DataKey> {
    const provider = this.providers.find(
      (p) => p.id === stored.provider && p.kekRef === stored.kekRef,
    );
    if (!provider) {
      throw new EncryptionKeyUnavailableError(
        `The data key v${stored.version} is wrapped by provider ${stored.provider}:${stored.kekRef}, which is not configured`,
      );
    }
    const unwrapped = Buffer.from(
      await provider.unwrap(stored.wrappedKey, { version: stored.version }),
    );
    if (unwrapped.byteLength !== DATA_KEY_BYTES) {
      throw new EncryptionKeyUnavailableError(
        `The data key v${stored.version} has ${unwrapped.byteLength} bytes, expected ${DATA_KEY_BYTES}`,
      );
    }
    return { version: stored.version, key: unwrapped };
  }

  private async query<T>(fn: () => Promise<T>): Promise<T> {
    try {
      return await fn();
    } catch (error) {
      throw new EncryptionKeyUnavailableError(
        "Cannot load the data key from Postgres",
        { cause: error },
      );
    }
  }

  /**
   * Shares one in-flight load per entry, forgets failures immediately, and
   * drops expired entries so unwrapped keys leave memory after the TTL.
   */
  private cached(id: string, load: () => Promise<DataKey>): Promise<DataKey> {
    const now = this.now();
    for (const [entryId, entry] of this.cache) {
      if (entry.expiresAt <= now) this.cache.delete(entryId);
    }
    const hit = this.cache.get(id);
    if (hit) return hit.value;

    const value = load();
    this.cache.set(id, { expiresAt: now + this.cacheTtlMs, value });
    value.catch(() => {
      if (this.cache.get(id)?.value === value) this.cache.delete(id);
    });
    return value;
  }
}
