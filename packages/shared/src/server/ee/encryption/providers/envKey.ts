import {
  createCipheriv,
  createDecipheriv,
  hkdfSync,
  randomBytes,
} from "node:crypto";
import { EncryptionKeyUnavailableError } from "../errors";
import { scopeLabel, type KeyProvider, type KeyWrapContext } from "./types";

const NONCE_BYTES = 12;
const TAG_BYTES = 16;
const DATA_KEY_BYTES = 32;
const WRAPPED_KEY_BYTES = NONCE_BYTES + DATA_KEY_BYTES + TAG_BYTES;

const ENV_KEY_PROVIDER_ID = "env";
const ENV_KEY_KEK_REF = "v1";

/**
 * Wraps data keys with a key derived from `ENCRYPTION_KEY` by HKDF, so the raw
 * value that already encrypts LLM API keys is not reused directly.
 *
 * Wrapped key: nonce (12 B) | AES-256-GCM ciphertext (32 B) | tag (16 B). The
 * scope and version are additional authenticated data.
 */
export function createEnvKeyProvider(encryptionKeyHex: string): KeyProvider {
  if (!/^[0-9a-fA-F]{64}$/.test(encryptionKeyHex)) {
    throw new EncryptionKeyUnavailableError(
      "ENCRYPTION_KEY must be 64 hex characters (256 bits)",
    );
  }
  const kek = Buffer.from(
    hkdfSync(
      "sha256",
      Buffer.from(encryptionKeyHex, "hex"),
      Buffer.alloc(0),
      Buffer.from("langfuse/encryption-keys/kek/v1", "ascii"),
      32,
    ),
  );

  return {
    id: ENV_KEY_PROVIDER_ID,
    kekRef: ENV_KEY_KEK_REF,

    async wrap(dataKey, context) {
      if (dataKey.byteLength !== DATA_KEY_BYTES) {
        throw new RangeError(
          `Data keys are ${DATA_KEY_BYTES} bytes, got ${dataKey.byteLength}`,
        );
      }
      const nonce = randomBytes(NONCE_BYTES);
      const cipher = createCipheriv("aes-256-gcm", kek, nonce, {
        authTagLength: TAG_BYTES,
      });
      cipher.setAAD(wrapAdditionalData(context));
      const ciphertext = Buffer.concat([
        cipher.update(dataKey),
        cipher.final(),
      ]);
      return Buffer.concat([nonce, ciphertext, cipher.getAuthTag()]);
    },

    async unwrap(wrappedKey, context) {
      if (wrappedKey.byteLength !== WRAPPED_KEY_BYTES) {
        throw new EncryptionKeyUnavailableError(
          `Wrapped ${scopeLabel(context.scope)} key v${context.version} has ${wrappedKey.byteLength} bytes, expected ${WRAPPED_KEY_BYTES}`,
        );
      }
      const bytes = Buffer.from(wrappedKey);
      try {
        const decipher = createDecipheriv(
          "aes-256-gcm",
          kek,
          bytes.subarray(0, NONCE_BYTES),
          { authTagLength: TAG_BYTES },
        );
        decipher.setAAD(wrapAdditionalData(context));
        decipher.setAuthTag(bytes.subarray(NONCE_BYTES + DATA_KEY_BYTES));
        return Buffer.concat([
          decipher.update(
            bytes.subarray(NONCE_BYTES, NONCE_BYTES + DATA_KEY_BYTES),
          ),
          decipher.final(),
        ]);
      } catch (error) {
        throw new EncryptionKeyUnavailableError(
          `ENCRYPTION_KEY does not unwrap the ${scopeLabel(context.scope)} data key v${context.version}. Was ENCRYPTION_KEY changed after the key was created?`,
          { cause: error },
        );
      }
    },
  };
}

function wrapAdditionalData(context: KeyWrapContext): Buffer {
  return Buffer.from(
    `langfuse/encryption-keys/${scopeLabel(context.scope)}/v${context.version}`,
    "utf8",
  );
}
