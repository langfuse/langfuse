import { prisma } from "../../../db";
import { env } from "../../../env";
import {
  isEnvelope,
  openEnvelope,
  readEnvelopeHeader,
  sealEnvelope,
} from "./envelope";
import { EncryptionKeyUnavailableError } from "./errors";
import { Keyring } from "./keyring";
import { createPrismaEncryptionKeyStore } from "./keyStore";
import { createEnvKeyProvider } from "./providers/envKey";

let defaultKeyring: Keyring | undefined;

/**
 * The process-wide keyring: keys in Postgres, wrapped by ENCRYPTION_KEY.
 * Created on first use, so deployments that never meet an LFE1 value need
 * neither ENCRYPTION_KEY nor the table.
 */
function getDefaultKeyring(): Keyring {
  if (!defaultKeyring) {
    if (!env.ENCRYPTION_KEY) {
      throw new EncryptionKeyUnavailableError(
        "ENCRYPTION_KEY is not set, but it is required to encrypt or decrypt LFE1 values",
      );
    }
    defaultKeyring = new Keyring({
      store: createPrismaEncryptionKeyStore(prisma),
      providers: [createEnvKeyProvider(env.ENCRYPTION_KEY)],
    });
  }
  return defaultKeyring;
}

/**
 * Encrypts a value with the instance data key. Callers decide with the
 * policy whether to encrypt at all; this always encrypts or throws.
 */
export async function encryptInstanceValue(
  params: { plaintext: Uint8Array; context: string; compress: boolean },
  keyring?: Keyring,
): Promise<Buffer> {
  const { version, key } = await (
    keyring ?? getDefaultKeyring()
  ).getActiveKey();
  return sealEnvelope({
    plaintext: params.plaintext,
    dataKey: key,
    keyVersion: version,
    context: params.context,
    compress: params.compress,
  });
}

/**
 * Decrypts an LFE1 value and returns any other value unchanged, so plaintext
 * written before encryption was turned on stays readable. Ignores the license
 * and the setting: once written, encrypted data stays readable.
 */
export async function decryptValue(
  params: { value: Uint8Array; context: string },
  keyring?: Keyring,
): Promise<Uint8Array> {
  if (!isEnvelope(params.value)) return params.value;

  const { keyVersion } = readEnvelopeHeader(params.value);
  const key = await (keyring ?? getDefaultKeyring()).getKey(keyVersion);
  return openEnvelope({
    envelope: params.value,
    dataKey: key,
    context: params.context,
  });
}
