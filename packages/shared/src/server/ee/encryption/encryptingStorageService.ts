import { Readable } from "node:stream";
import { type StorageService } from "../../services/StorageService";
import { isEnvelope } from "./envelope";
import { DecryptionError } from "./errors";
import { type Keyring } from "./keyring";
import { decryptValue, encryptInstanceValue } from "./values";

const ENCRYPTED_CONTENT_TYPE = "application/octet-stream";

type UploadFileParams = Parameters<StorageService["uploadFile"]>[0];

/**
 * Encrypts event-bucket objects with the instance data key before upload and
 * decrypts them after download, on every storage backend.
 *
 * - Writes: when `encryptWrites`, `uploadJson` and `uploadFile` compress,
 *   encrypt and upload bytes as application/octet-stream. Streams are
 *   buffered first; every event-bucket upload is size-capped.
 * - Reads: `download` and `downloadBytes` decrypt LFE1 objects whatever
 *   `encryptWrites` says, and pass other objects through, so turning
 *   encryption on needs no migration. `rejectPlaintext` fails those instead.
 * - The full object key is the additional authenticated data, so an object
 *   cannot be moved to another project, entity or prefix, and a queued job
 *   reads the key it was given whatever the prefix is configured to now.
 * - Listing, deletion, object metadata and signed download URLs work on keys
 *   and pass through. Upload paths that would bypass encryption throw while writes
 *   are encrypted.
 */
export class EncryptingStorageService implements StorageService {
  constructor(
    private readonly inner: StorageService,
    private readonly options: {
      encryptWrites: boolean;
      rejectPlaintext: boolean;
      keyring?: Keyring;
    },
  ) {}

  async uploadJson(
    path: string,
    body: Record<string, unknown>[] | Record<string, unknown>,
  ): Promise<void> {
    if (!this.options.encryptWrites) return this.inner.uploadJson(path, body);
    await this.uploadEncrypted({
      fileName: path,
      plaintext: Buffer.from(JSON.stringify(body), "utf8"),
    });
  }

  async uploadFile(params: UploadFileParams): Promise<void> {
    if (!this.options.encryptWrites) return this.inner.uploadFile(params);
    await this.uploadEncrypted({
      fileName: params.fileName,
      plaintext: await toBytes(params.data),
    });
  }

  async uploadFileBuffered(
    params: Parameters<StorageService["uploadFileBuffered"]>[0],
  ): ReturnType<StorageService["uploadFileBuffered"]> {
    if (!this.options.encryptWrites) {
      return this.inner.uploadFileBuffered(params);
    }
    await this.uploadEncrypted({
      fileName: params.fileName,
      plaintext: await toBytes(params.data),
    });
    return undefined;
  }

  async uploadWithSignedUrl(
    params: Parameters<StorageService["uploadWithSignedUrl"]>[0],
  ): ReturnType<StorageService["uploadWithSignedUrl"]> {
    this.assertWritesNotEncrypted("uploadWithSignedUrl");
    return this.inner.uploadWithSignedUrl(params);
  }

  async getSignedUploadUrl(
    params: Parameters<StorageService["getSignedUploadUrl"]>[0],
  ): Promise<string> {
    this.assertWritesNotEncrypted("getSignedUploadUrl");
    return this.inner.getSignedUploadUrl(params);
  }

  async download(path: string): Promise<string> {
    const bytes = await this.downloadBytes(path);
    return Buffer.from(
      bytes.buffer,
      bytes.byteOffset,
      bytes.byteLength,
    ).toString("utf8");
  }

  async downloadBytes(path: string): Promise<Uint8Array> {
    const stored = await this.inner.downloadBytes(path);
    if (!isEnvelope(stored)) {
      if (this.options.rejectPlaintext) {
        throw new DecryptionError(
          `Event-bucket object ${path} is not encrypted and LANGFUSE_S3_EVENT_UPLOAD_ENCRYPTION_REJECT_PLAINTEXT=true`,
        );
      }
      return stored;
    }
    try {
      return await decryptValue(
        { value: stored, context: path },
        this.options.keyring,
      );
    } catch (error) {
      if (error instanceof DecryptionError) {
        throw new DecryptionError(
          `Cannot decrypt event-bucket object ${path}: ${error.message}`,
          { cause: error },
        );
      }
      throw error;
    }
  }

  listFiles(prefix: string) {
    return this.inner.listFiles(prefix);
  }

  listFilePage(params: Parameters<StorageService["listFilePage"]>[0]) {
    return this.inner.listFilePage(params);
  }

  getSignedUrl(
    fileName: string,
    ttlSeconds: number,
    asAttachment?: boolean,
    responseContentType?: string,
  ) {
    return this.inner.getSignedUrl(
      fileName,
      ttlSeconds,
      asAttachment,
      responseContentType,
    );
  }

  get canOverrideResponseHeaders() {
    return this.inner.canOverrideResponseHeaders;
  }

  getObjectContentLength(path: string) {
    return this.inner.getObjectContentLength(path);
  }

  getObjectContentType(path: string) {
    return this.inner.getObjectContentType(path);
  }

  deleteFiles(paths: string[]) {
    return this.inner.deleteFiles(paths);
  }

  private async uploadEncrypted(params: {
    fileName: string;
    plaintext: Uint8Array;
  }): Promise<void> {
    const envelope = await encryptInstanceValue(
      {
        plaintext: params.plaintext,
        context: params.fileName,
        compress: true,
      },
      this.options.keyring,
    );
    await this.inner.uploadFile({
      fileName: params.fileName,
      fileType: ENCRYPTED_CONTENT_TYPE,
      data: envelope,
    });
  }

  private assertWritesNotEncrypted(method: string): void {
    if (this.options.encryptWrites) {
      throw new Error(
        `${method} would bypass event-bucket encryption and is not supported while LANGFUSE_S3_EVENT_UPLOAD_ENCRYPTION_ENABLED=true`,
      );
    }
  }
}

async function toBytes(data: UploadFileParams["data"]): Promise<Uint8Array> {
  if (typeof data === "string") return Buffer.from(data, "utf8");
  if (data instanceof Uint8Array) return data;
  if (data instanceof Readable) {
    const chunks: Buffer[] = [];
    for await (const chunk of data) {
      chunks.push(
        typeof chunk === "string"
          ? Buffer.from(chunk, "utf8")
          : Buffer.from(chunk),
      );
    }
    return Buffer.concat(chunks);
  }
  throw new TypeError(
    "Unsupported data type. Must be Readable, string or bytes.",
  );
}
