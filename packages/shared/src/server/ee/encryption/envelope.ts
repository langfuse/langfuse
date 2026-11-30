import {
  createCipheriv,
  createDecipheriv,
  hkdfSync,
  randomBytes,
} from "node:crypto";
import { zstdCompressSync, zstdDecompressSync } from "node:zlib";
import { DecryptionError } from "./errors";

/**
 * The LFE1 envelope, shared by every store that Langfuse encrypts itself:
 *
 *   "LFE1" | keyVersion (uint32 BE) | flags (1 B) | salt (16 B) | ciphertext | tag (16 B)
 *
 * Each value is encrypted with AES-256-GCM under its own key and nonce, both
 * derived with HKDF-SHA256 from the data key and the random salt. Random
 * 96-bit nonces under one key would cap a key at about 2^32 values; a fresh
 * key per value removes that limit for long-lived shared keys.
 *
 * The additional authenticated data is the 25-byte header followed by the
 * caller's context (UTF-8), so neither the header nor the binding to a
 * context can be changed without failing authentication.
 *
 * `lfe1.vectors.json` pins the format. Other implementations (the Rust port)
 * must decrypt those vectors.
 */

const MAGIC = Buffer.from("LFE1", "ascii");
const KEY_VERSION_OFFSET = MAGIC.length;
const FLAGS_OFFSET = KEY_VERSION_OFFSET + 4;
const SALT_OFFSET = FLAGS_OFFSET + 1;
const SALT_BYTES = 16;
const HEADER_BYTES = SALT_OFFSET + SALT_BYTES;
const TAG_BYTES = 16;
const DATA_KEY_BYTES = 32;
const VALUE_KEY_BYTES = 32;
const NONCE_BYTES = 12;
const HKDF_INFO = Buffer.from("langfuse/lfe1/value-key", "ascii");

const ENVELOPE_OVERHEAD_BYTES = HEADER_BYTES + TAG_BYTES;

// Flags byte: bit 0 = zstd-compressed, bit 1 = project-scoped key. Any other
// bit set is unknown and rejected.
const FLAG_COMPRESSED = 1;
const FLAG_PROJECT_SCOPE = 2;
const MAX_KNOWN_FLAGS = FLAG_COMPRESSED + FLAG_PROJECT_SCOPE;

const hasFlag = (flags: number, flag: number) =>
  Math.floor(flags / flag) % 2 === 1;

export type EnvelopeScope = "instance" | "project";

export type EnvelopeHeader = {
  keyVersion: number;
  scope: EnvelopeScope;
  compressed: boolean;
};

/**
 * True when the bytes start with the LFE1 magic. Plaintext JSON never does,
 * so readers use this to let plaintext and ciphertext coexist.
 */
export function isEnvelope(bytes: Uint8Array): boolean {
  return (
    bytes.byteLength >= MAGIC.length &&
    bytes[0] === MAGIC[0] &&
    bytes[1] === MAGIC[1] &&
    bytes[2] === MAGIC[2] &&
    bytes[3] === MAGIC[3]
  );
}

export function readEnvelopeHeader(envelope: Uint8Array): EnvelopeHeader {
  if (!isEnvelope(envelope)) {
    throw new DecryptionError("Value is not an LFE1 envelope");
  }
  if (envelope.byteLength < ENVELOPE_OVERHEAD_BYTES) {
    throw new DecryptionError("LFE1 envelope is truncated");
  }
  const bytes = asBuffer(envelope);
  const flags = bytes.readUInt8(FLAGS_OFFSET);
  if (flags > MAX_KNOWN_FLAGS) {
    throw new DecryptionError(
      `LFE1 envelope has unknown flags 0x${flags.toString(16)}`,
    );
  }
  return {
    keyVersion: bytes.readUInt32BE(KEY_VERSION_OFFSET),
    scope: hasFlag(flags, FLAG_PROJECT_SCOPE) ? "project" : "instance",
    compressed: hasFlag(flags, FLAG_COMPRESSED),
  };
}

export function sealEnvelope(params: {
  plaintext: Uint8Array;
  dataKey: Uint8Array;
  keyVersion: number;
  scope: EnvelopeScope;
  /** Bound as additional authenticated data; required again to open. */
  context: string;
  /** zstd before encryption. Worth it for JSON; skip for small values. */
  compress: boolean;
}): Buffer {
  assertDataKey(params.dataKey);
  if (
    !Number.isInteger(params.keyVersion) ||
    params.keyVersion < 0 ||
    params.keyVersion > 0xffff_ffff
  ) {
    throw new RangeError(
      `LFE1 key version must be a uint32, got ${params.keyVersion}`,
    );
  }

  const header = Buffer.alloc(HEADER_BYTES);
  MAGIC.copy(header, 0);
  header.writeUInt32BE(params.keyVersion, KEY_VERSION_OFFSET);
  header.writeUInt8(
    (params.compress ? FLAG_COMPRESSED : 0) +
      (params.scope === "project" ? FLAG_PROJECT_SCOPE : 0),
    FLAGS_OFFSET,
  );
  const salt = randomBytes(SALT_BYTES);
  salt.copy(header, SALT_OFFSET);

  const body = params.compress
    ? zstdCompressSync(params.plaintext)
    : params.plaintext;
  const { key, nonce } = deriveValueKey(params.dataKey, salt);
  const cipher = createCipheriv("aes-256-gcm", key, nonce, {
    authTagLength: TAG_BYTES,
  });
  cipher.setAAD(additionalData(header, params.context));
  const ciphertext = cipher.update(body);
  const final = cipher.final();
  return Buffer.concat([header, ciphertext, final, cipher.getAuthTag()]);
}

/**
 * Decrypts and, when flagged, decompresses an envelope. Throws
 * `DecryptionError` for a wrong key or context and for any modified byte.
 */
export function openEnvelope(params: {
  envelope: Uint8Array;
  dataKey: Uint8Array;
  context: string;
}): Buffer {
  assertDataKey(params.dataKey);
  const header = readEnvelopeHeader(params.envelope);
  const bytes = asBuffer(params.envelope);
  const salt = bytes.subarray(SALT_OFFSET, HEADER_BYTES);
  const ciphertext = bytes.subarray(HEADER_BYTES, bytes.byteLength - TAG_BYTES);
  const tag = bytes.subarray(bytes.byteLength - TAG_BYTES);

  const { key, nonce } = deriveValueKey(params.dataKey, salt);
  let body: Buffer;
  try {
    const decipher = createDecipheriv("aes-256-gcm", key, nonce, {
      authTagLength: TAG_BYTES,
    });
    decipher.setAAD(
      additionalData(bytes.subarray(0, HEADER_BYTES), params.context),
    );
    decipher.setAuthTag(tag);
    body = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
  } catch (error) {
    throw new DecryptionError(
      "LFE1 envelope failed authentication: wrong key or context, or the value was modified",
      { cause: error },
    );
  }

  if (!header.compressed) return body;
  try {
    return zstdDecompressSync(body);
  } catch (error) {
    throw new DecryptionError("LFE1 envelope payload is not valid zstd", {
      cause: error,
    });
  }
}

function deriveValueKey(
  dataKey: Uint8Array,
  salt: Uint8Array,
): { key: Buffer; nonce: Buffer } {
  const okm = Buffer.from(
    hkdfSync("sha256", dataKey, salt, HKDF_INFO, VALUE_KEY_BYTES + NONCE_BYTES),
  );
  return {
    key: okm.subarray(0, VALUE_KEY_BYTES),
    nonce: okm.subarray(VALUE_KEY_BYTES),
  };
}

function additionalData(header: Uint8Array, context: string): Buffer {
  return Buffer.concat([header, Buffer.from(context, "utf8")]);
}

function assertDataKey(dataKey: Uint8Array): void {
  if (dataKey.byteLength !== DATA_KEY_BYTES) {
    throw new RangeError(
      `LFE1 data keys are ${DATA_KEY_BYTES} bytes, got ${dataKey.byteLength}`,
    );
  }
}

function asBuffer(bytes: Uint8Array): Buffer {
  return Buffer.isBuffer(bytes)
    ? bytes
    : Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
}
