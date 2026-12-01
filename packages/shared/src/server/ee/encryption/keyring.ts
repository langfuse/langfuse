import { randomBytes } from "node:crypto";
import { DecryptionError, EncryptionKeyUnavailableError } from "./errors";
import { type EncryptionKeyStore, type StoredEncryptionKey } from "./keyStore";
import { scopeLabel, type KeyProvider, type KeyScope } from "./providers/types";

const DATA_KEY_BYTES = 32;
const DEFAULT_CACHE_TTL_MS = 15 * 60 * 1000;
// encryption_keys.version is a Postgres INTEGER; LFE1 headers allow any uint32.
const MAX_STORED_KEY_VERSION = 2_147_483_647;

export type DataKey = { version: number; key: Buffer };

type CacheEntry<T> = { expiresAt: number; value: Promise<T> };

/**
 * Finds the data key for a scope and keeps unwrapped keys only in process
 * memory, for `cacheTtlMs`. A scope's first key is created on first use; when
 * pods race, the unique index keeps one row and every pod reads that row.
 *
 * Fails closed: any problem loading a key throws, so callers never fall back
 * to plaintext.
 */
export class Keyring {
  private readonly store: EncryptionKeyStore;
  private readonly providers: readonly KeyProvider[];
  private readonly cacheTtlMs: number;
  private readonly now: () => number;
  private readonly activeKeys = new Map<string, CacheEntry<DataKey>>();
  private readonly versionKeys = new Map<string, CacheEntry<Buffer>>();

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

  /** The key new values of the scope are encrypted with. */
  getActiveKey(scope: KeyScope): Promise<DataKey> {
    return this.cached(this.activeKeys, scopeLabel(scope), () =>
      this.loadActiveKey(scope),
    );
  }

  /** The key a stored value names by version, active or decrypt-only. */
  getKey(scope: KeyScope, version: number): Promise<Buffer> {
    // The version comes from an unauthenticated header. One the table cannot
    // hold is a bad value, not a store outage.
    if (
      !Number.isInteger(version) ||
      version < 1 ||
      version > MAX_STORED_KEY_VERSION
    ) {
      return Promise.reject(
        new DecryptionError(
          `No ${scopeLabel(scope)} data key v${version} can exist`,
        ),
      );
    }
    return this.cached(
      this.versionKeys,
      `${scopeLabel(scope)}/v${version}`,
      async () => {
        const stored = await this.query(
          () => this.store.findVersion(scope, version),
          scope,
        );
        if (!stored) {
          throw new DecryptionError(
            `No ${scopeLabel(scope)} data key v${version} exists`,
          );
        }
        return this.unwrap(scope, stored);
      },
    );
  }

  private async loadActiveKey(scope: KeyScope): Promise<DataKey> {
    const stored =
      (await this.query(() => this.store.findActive(scope), scope)) ??
      (await this.createActiveKey(scope));
    const key = await this.unwrap(scope, stored);
    this.versionKeys.set(`${scopeLabel(scope)}/v${stored.version}`, {
      expiresAt: this.now() + this.cacheTtlMs,
      value: Promise.resolve(key),
    });
    return { version: stored.version, key };
  }

  /**
   * Adds the scope's next key version, after any decrypt-only ones, and reads
   * the active key back: another pod may have inserted first, and its key is
   * the one every pod must use.
   */
  private async createActiveKey(scope: KeyScope): Promise<StoredEncryptionKey> {
    const latest = await this.query(
      () => this.store.findLatestVersion(scope),
      scope,
    );
    const version = (latest ?? 0) + 1;
    const provider = this.providers[0];
    const wrappedKey = await provider.wrap(randomBytes(DATA_KEY_BYTES), {
      scope,
      version,
    });
    await this.query(
      () =>
        this.store.insertIfAbsent(scope, {
          version,
          wrappedKey,
          provider: provider.id,
          kekRef: provider.kekRef,
        }),
      scope,
    );
    const stored = await this.query(() => this.store.findActive(scope), scope);
    if (!stored) {
      throw new EncryptionKeyUnavailableError(
        `Created the ${scopeLabel(scope)} data key v${version}, but cannot read it back`,
      );
    }
    return stored;
  }

  private async unwrap(
    scope: KeyScope,
    stored: StoredEncryptionKey,
  ): Promise<Buffer> {
    const provider = this.providers.find(
      (p) => p.id === stored.provider && p.kekRef === stored.kekRef,
    );
    if (!provider) {
      throw new EncryptionKeyUnavailableError(
        `The ${scopeLabel(scope)} data key v${stored.version} is wrapped by provider ${stored.provider}:${stored.kekRef}, which is not configured`,
      );
    }
    const key = Buffer.from(
      await provider.unwrap(stored.wrappedKey, {
        scope,
        version: stored.version,
      }),
    );
    if (key.byteLength !== DATA_KEY_BYTES) {
      throw new EncryptionKeyUnavailableError(
        `The ${scopeLabel(scope)} data key v${stored.version} has ${key.byteLength} bytes, expected ${DATA_KEY_BYTES}`,
      );
    }
    return key;
  }

  private async query<T>(fn: () => Promise<T>, scope: KeyScope): Promise<T> {
    try {
      return await fn();
    } catch (error) {
      throw new EncryptionKeyUnavailableError(
        `Cannot load the ${scopeLabel(scope)} data key from Postgres`,
        { cause: error },
      );
    }
  }

  /**
   * Shares one in-flight load per key, forgets failures immediately, and
   * drops expired entries so unwrapped keys leave memory after the TTL.
   */
  private cached<T>(
    cache: Map<string, CacheEntry<T>>,
    cacheKey: string,
    load: () => Promise<T>,
  ): Promise<T> {
    const now = this.now();
    for (const [key, entry] of cache) {
      if (entry.expiresAt <= now) cache.delete(key);
    }
    const hit = cache.get(cacheKey);
    if (hit) return hit.value;

    const value = load();
    cache.set(cacheKey, { expiresAt: now + this.cacheTtlMs, value });
    value.catch(() => {
      if (cache.get(cacheKey)?.value === value) cache.delete(cacheKey);
    });
    return value;
  }
}
