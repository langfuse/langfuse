/** Bound to every wrapped key, so a wrapped key cannot be moved to another version. */
export type KeyWrapContext = { version: number };

/**
 * Wraps and unwraps data keys with a key-encryption key (KEK). Providers never
 * see data: values are always encrypted locally with the LFE1 envelope, so a
 * provider is called only when a data key is created or not yet cached.
 *
 * Each wrapped key records `id` and `kekRef`, so a stored key can always be
 * unwrapped by the provider that wrapped it, and moving to another provider
 * only rewraps rows.
 */
export interface KeyProvider {
  /** Provider family, stored with each wrapped key. E.g. "env". */
  readonly id: string;
  /** Which KEK of that provider wrapped the key. E.g. "v1" or a KMS key ARN. */
  readonly kekRef: string;
  wrap(dataKey: Uint8Array, context: KeyWrapContext): Promise<Uint8Array>;
  unwrap(wrappedKey: Uint8Array, context: KeyWrapContext): Promise<Uint8Array>;
}
