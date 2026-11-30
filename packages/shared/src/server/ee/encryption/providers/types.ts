/** Who a data key belongs to. The S3 event bucket uses the instance scope. */
export type KeyScope =
  | { type: "instance" }
  | { type: "project"; projectId: string };

export const INSTANCE_SCOPE: KeyScope = { type: "instance" };

/** Bound to every wrapped key, so a wrapped key cannot be moved to another scope or version. */
export type KeyWrapContext = { scope: KeyScope; version: number };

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

export function scopeLabel(scope: KeyScope): string {
  return scope.type === "instance" ? "instance" : `project:${scope.projectId}`;
}
