/**
 * A stored value cannot be decrypted: it is malformed, was tampered with, was
 * moved to another context, or its key version no longer exists. Retrying
 * cannot help, so callers treat it as a permanent failure.
 */
export class DecryptionError extends Error {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = "DecryptionError";
  }
}

/**
 * A data key cannot be loaded or created right now: `ENCRYPTION_KEY` is
 * missing or does not unwrap the stored key, or Postgres is unavailable.
 * Writes fail closed and never fall back to plaintext. The cause may be fixed
 * by configuration, so callers retry.
 */
export class EncryptionKeyUnavailableError extends Error {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = "EncryptionKeyUnavailableError";
  }
}

/** By name, so it also matches across duplicate module instances. */
export function isDecryptionError(error: unknown): error is DecryptionError {
  return error instanceof Error && error.name === "DecryptionError";
}
