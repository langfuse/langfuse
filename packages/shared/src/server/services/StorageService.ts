/* oxlint-disable unicorn/throw-new-error -- baseline before rule enablement */
import { readFileSync } from "node:fs";
import { Readable } from "stream";
import { pipeline } from "stream/promises";
import {
  DeleteObjectsCommand,
  GetObjectCommand,
  HeadObjectCommand,
  ListObjectsV2Command,
  PutObjectCommand,
  PutObjectCommandInput,
  S3Client,
  type S3ClientConfig,
} from "@aws-sdk/client-s3";
import { Upload } from "@aws-sdk/lib-storage";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { NodeHttpHandler } from "@smithy/node-http-handler";
import {
  BlobSASPermissions,
  BlobServiceClient,
  ContainerClient,
  StorageSharedKeyCredential,
  newPipeline,
  type RequestPolicyFactory,
} from "@azure/storage-blob";
import { Storage, Bucket, GetSignedUrlConfig } from "@google-cloud/storage";
import { JWT } from "google-auth-library";
import { logger } from "../logger";
import { env } from "../../env";
import { GCPServiceAccountKeySchema } from "../../interfaces/customLLMProviderConfigSchemas";
import { normalizeBlobStorageRegion } from "../../utils/stringChecks";
import { backOff } from "exponential-backoff";
import { ServiceUnavailableError } from "../../errors/ServiceUnavailableError";
import {
  BufferedStreamUploader,
  type UploadPartStats,
} from "./BufferedStreamUploader";
import { S3ChunkedUploadStrategy } from "./S3ChunkedUploadStrategy";
import { addS3ContentMd5Middleware } from "./s3ContentMd5";
import {
  buildS3RequestDiagnostics,
  isS3DiagnosableError,
  type S3DiagnosticsContext,
} from "./s3SigningDiagnostics";
import * as objectstorage from "oci-objectstorage";
import * as common from "oci-common";
import { UploadManager as OciUploadManager } from "oci-objectstorage";
import { URL } from "node:url";
import {
  getSecureOutboundHttpAgents,
  type OutboundUrlConnectionValidationOptions,
} from "../outbound-url/connection";

import { isS3SlowDownError } from "./s3ThrottleError";

const GOOGLE_CLOUD_STORAGE_AUTH_SCOPES = [
  "https://www.googleapis.com/auth/iam",
  "https://www.googleapis.com/auth/cloud-platform",
  "https://www.googleapis.com/auth/devstorage.full_control",
];

/**
 * Build a Storage `authClient` from a service-account JSON string or file path.
 * Parses and validates the key before constructing the JWT so unexpected
 * credential types are rejected at initialization.
 */
function createGoogleCloudStorageAuthClient(googleCloudCredentials: string) {
  const trimmed = googleCloudCredentials.trim();
  const raw = trimmed.startsWith("{")
    ? JSON.parse(trimmed)
    : JSON.parse(readFileSync(trimmed, "utf8"));
  const key = GCPServiceAccountKeySchema.parse(raw);

  return new JWT({
    email: key.client_email,
    key: key.private_key,
    projectId: key.project_id,
    scopes: GOOGLE_CLOUD_STORAGE_AUTH_SCOPES,
  });
}

/**
 * Response headers must be ISO-8859-1, and object keys may hold any Unicode
 * or a `"`. Such keys get an ASCII fallback plus an RFC 6266 `filename*`.
 */
export function attachmentContentDisposition(fileName: string) {
  const asciiFileName = fileName.replace(/[^\x20-\x7e]|["\\]/g, "_");
  if (asciiFileName === fileName) {
    return `attachment; filename="${fileName}"`;
  }
  const encodedFileName = encodeURIComponent(fileName).replace(
    /['()*]/g,
    (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`,
  );
  return `attachment; filename="${asciiFileName}"; filename*=UTF-8''${encodedFileName}`;
}

export interface S3SseConfig {
  serverSideEncryption?: string;
  sseKmsKeyId?: string;
}

export function buildS3SseParams(
  sseConfig?: S3SseConfig,
): Record<string, string> {
  const params: Record<string, string> = {};
  if (sseConfig?.serverSideEncryption) {
    params.ServerSideEncryption = sseConfig.serverSideEncryption;
    if (sseConfig.serverSideEncryption === "aws:kms" && sseConfig.sseKmsKeyId) {
      params.SSEKMSKeyId = sseConfig.sseKmsKeyId;
    }
  }
  return params;
}

type UploadFile = {
  fileName: string;
  fileType: string;
  data: Readable | string | Uint8Array;
  partSize?: number; // Optional: Part size in bytes for multipart uploads (S3 only)
  queueSize?: number; // Optional: Number of concurrent part uploads (S3 only)
};

type UploadFileBuffered = {
  fileName: string;
  fileType: string;
  data: Readable;
  partSizeBytes: number;
  // Optional per-call overrides. Default to env vars when absent (S3 only; Azure
  // maps maxConcurrentParts to its upload concurrency and ignores maxPartAttempts).
  maxConcurrentParts?: number;
  maxPartAttempts?: number;
  // Optional mutable sink populated with upload counters; readable by the caller
  // even when the upload throws. Only the S3 buffered path populates it.
  stats?: UploadPartStats;
};

type UploadWithSignedUrl = UploadFile & {
  expiresInSeconds: number;
};

/**
 * Whether a provider error says the object does not exist. Azure and OCI set
 * `statusCode`, GCS sets `code` and the S3 SDK sets `$metadata.httpStatusCode`.
 */
function isObjectNotFoundError(err: unknown): boolean {
  if (!err || typeof err !== "object") return false;
  const status =
    ("statusCode" in err && err.statusCode) ||
    ("code" in err && err.code) ||
    ("$metadata" in err &&
      err.$metadata &&
      typeof err.$metadata === "object" &&
      "httpStatusCode" in err.$metadata &&
      err.$metadata.httpStatusCode);
  return status === 404;
}

/**
 * Check if an error is a DNS lookup failure (EAI_AGAIN)
 * and throw ServiceUnavailableError if so, otherwise rethrow the original error
 */
/**
 * Resolves once the stream has data buffered or has ended, and rejects if it
 * fails first. The data stays buffered, so the stream can still be piped.
 */
export function waitUntilReadable(stream: Readable): Promise<void> {
  return new Promise((resolve, reject) => {
    function cleanup() {
      stream.off("readable", onReady);
      stream.off("end", onReady);
      stream.off("error", onError);
    }
    function onReady() {
      cleanup();
      resolve();
    }
    function onError(err: Error) {
      cleanup();
      reject(err);
    }
    stream.on("readable", onReady);
    stream.on("end", onReady);
    stream.on("error", onError);
  });
}

function handleStorageError(err: unknown, operation: string): never {
  // Check if error has a code property matching EAI_AGAIN
  if (
    err &&
    typeof err === "object" &&
    "code" in err &&
    err.code === "EAI_AGAIN"
  ) {
    logger.error(`DNS lookup failure during ${operation}`, err);
    throw Object.assign(
      new ServiceUnavailableError(
        "Storage service temporarily unavailable due to network issues",
      ),
      { cause: err },
    );
  }
  // For other errors, throw with the original cause preserved
  const wrapped = new Error(`Failed to ${operation}`, { cause: err });
  // Preserve provider-specific details (e.g. GCS <Details> XML element)
  // so they surface when Winston spreads the error's enumerable properties.
  if (
    err &&
    typeof err === "object" &&
    "Details" in err &&
    typeof (err as { Details?: unknown }).Details === "string"
  ) {
    (wrapped as unknown as { Details: string }).Details = (
      err as { Details: string }
    ).Details;
  }
  throw wrapped;
}

function createS3RequestHandler(
  connectionValidation?: OutboundUrlConnectionValidationOptions,
  s3RequestTimeoutMs?: number,
): NodeHttpHandler {
  const agentOptions = {
    maxSockets: env.LANGFUSE_S3_CONCURRENT_WRITES,
    timeout: env.LANGFUSE_S3_SOCKET_IDLE_TIMEOUT_MS,
  };
  const timeout =
    s3RequestTimeoutMs === undefined
      ? {}
      : { requestTimeout: s3RequestTimeoutMs, throwOnRequestTimeout: true };

  if (!connectionValidation) {
    // Both agents need the limit: plain-HTTP endpoints (e.g. MinIO) go through
    // httpAgent, which otherwise stays at the SDK default of 50 sockets.
    return new NodeHttpHandler({
      ...timeout,
      httpAgent: agentOptions,
      httpsAgent: agentOptions,
    });
  }

  const { httpAgent, httpsAgent } = getSecureOutboundHttpAgents(
    connectionValidation,
    agentOptions,
  );

  return new NodeHttpHandler({
    ...timeout,
    httpAgent,
    httpsAgent,
  });
}

/**
 * Register a diagnostics middleware on an {@link S3Client} that logs the
 * structured error and request context when a request fails with a
 * signing/authorization or backend-configuration error (see
 * {@link isS3DiagnosableError}).
 *
 * Runs at the `deserialize` step so the SDK has already turned the response
 * into a typed exception with request IDs and status code. Logging is gated to
 * actionable, non-retryable errors so unrelated or transient failures
 * (`NoSuchKey`, throttling/`SlowDown`, timeouts) don't emit noise or one line
 * per SDK retry. Best-effort: never alters or masks the original failure.
 */
function addS3DiagnosticsMiddleware(
  client: S3Client,
  context: S3DiagnosticsContext,
): void {
  type S3MiddlewareArgs = { request?: unknown };
  type S3MiddlewareNext = (args: S3MiddlewareArgs) => Promise<unknown>;

  const diagnosticsMiddleware =
    (next: S3MiddlewareNext) => async (args: S3MiddlewareArgs) => {
      try {
        return await next(args);
      } catch (err) {
        try {
          const diagnostics = buildS3RequestDiagnostics(
            args.request,
            err,
            context,
          );
          if (isS3DiagnosableError(diagnostics.error)) {
            logger.warn("S3 request failed; emitting diagnostics", diagnostics);
          }
        } catch {
          // Never let diagnostics logging mask the original failure.
        }
        throw err;
      }
    };

  client.middlewareStack.add(
    diagnosticsMiddleware as unknown as Parameters<
      typeof client.middlewareStack.add
    >[0],
    {
      step: "deserialize",
      priority: "high",
      name: "langfuseS3Diagnostics",
      tags: ["LANGFUSE", "DIAGNOSTICS"],
      override: true,
    },
  );
}

function createAzureBlobPipeline(
  sharedKeyCredential: StorageSharedKeyCredential,
  connectionValidation?: OutboundUrlConnectionValidationOptions,
): ReturnType<typeof newPipeline> {
  const pipeline = newPipeline(sharedKeyCredential);

  if (connectionValidation) {
    pipeline.factories.push(
      createSecureAzureBlobRequestPolicyFactory(connectionValidation),
    );
  }

  return pipeline;
}

function createSecureAzureBlobRequestPolicyFactory(
  connectionValidation: OutboundUrlConnectionValidationOptions,
): RequestPolicyFactory {
  const { httpAgent, httpsAgent } = getSecureOutboundHttpAgents(
    connectionValidation,
    { maxSockets: env.LANGFUSE_S3_CONCURRENT_WRITES },
  );

  return {
    create(nextPolicy) {
      return {
        sendRequest(request) {
          request.agent =
            new URL(request.url).protocol === "http:" ? httpAgent : httpsAgent;
          return nextPolicy.sendRequest(request);
        },
      };
    },
  };
}

function storageBodyToReadable(body: unknown): Readable {
  if (!body) return Readable.from([]);
  if (body instanceof Readable) return body;
  if (body instanceof Uint8Array) return Readable.from([body]);
  const candidate = body as {
    getReader?: () => unknown;
    [Symbol.asyncIterator]?: () => AsyncIterator<unknown>;
  };
  if (candidate.getReader) {
    return Readable.fromWeb(body as Parameters<typeof Readable.fromWeb>[0]);
  }
  if (candidate[Symbol.asyncIterator]) {
    return Readable.from(body as AsyncIterable<unknown>);
  }
  throw new TypeError("Unsupported storage download body");
}

async function storageBodyToBytes(body: unknown): Promise<Uint8Array> {
  if (!body) return new Uint8Array();
  if (body instanceof Uint8Array) return body;
  if (body instanceof ArrayBuffer) return new Uint8Array(body);

  const candidate = body as {
    transformToByteArray?: () => Promise<Uint8Array>;
    arrayBuffer?: () => Promise<ArrayBuffer>;
    getReader?: () => ReadableStreamDefaultReader<Uint8Array>;
    [Symbol.asyncIterator]?: () => AsyncIterator<unknown>;
  };
  if (candidate.transformToByteArray) {
    return candidate.transformToByteArray();
  }
  if (candidate.arrayBuffer) {
    return new Uint8Array(await candidate.arrayBuffer());
  }

  const chunks: Uint8Array[] = [];
  if (candidate[Symbol.asyncIterator]) {
    for await (const chunk of body as AsyncIterable<unknown>) {
      chunks.push(
        chunk instanceof Uint8Array
          ? chunk
          : new Uint8Array(Buffer.from(chunk as string)),
      );
    }
  } else if (candidate.getReader) {
    const reader = candidate.getReader();
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(value);
    }
  } else {
    throw new TypeError("Unsupported storage download body");
  }

  const byteLength = chunks.reduce(
    (total, chunk) => total + chunk.byteLength,
    0,
  );
  const bytes = new Uint8Array(byteLength);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return bytes;
}

type StorageFilePage = {
  files: { file: string; createdAt: Date }[];
  continuationToken?: string;
};

export interface StorageService {
  uploadFile(params: UploadFile): Promise<void>;

  // Returns upload counters when the implementation produces them (S3 buffered
  // path); undefined otherwise. Backward-compatible — existing callers ignore it.
  uploadFileBuffered(
    params: UploadFileBuffered,
  ): Promise<UploadPartStats | undefined>;

  uploadWithSignedUrl(
    params: UploadWithSignedUrl,
  ): Promise<{ signedUrl: string }>;

  uploadJson(
    path: string,
    body: Record<string, unknown>[] | Record<string, unknown>,
  ): Promise<void>;

  download(path: string): Promise<string>;

  downloadBytes(path: string): Promise<Uint8Array>;

  /**
   * Streams the stored object as raw bytes without buffering it in memory.
   */
  downloadStream(path: string): Promise<Readable>;

  listFiles(prefix: string): Promise<{ file: string; createdAt: Date }[]>;

  /**
   * One page of `listFiles`. `continuationToken` resumes after the previous
   * page; it is absent when the listing is finished.
   */
  listFilePage(params: {
    prefix: string;
    continuationToken?: string;
  }): Promise<StorageFilePage>;

  /**
   * Whether signed URLs can pin response headers such as Content-Type and
   * Content-Disposition. Without it, a URL holder controls how a browser
   * renders the object.
   */
  readonly canOverrideResponseHeaders: boolean;

  /**
   * `responseContentType` overrides the stored Content-Type for this URL only.
   * Providers that cannot override it serve the object as an attachment instead.
   */
  getSignedUrl(
    fileName: string,
    ttlSeconds: number,
    asAttachment?: boolean,
    responseContentType?: string,
  ): Promise<string>;

  getObjectContentLength(path: string): Promise<number | undefined>;

  /**
   * The Content-Type the provider serves the stored object with, or
   * `undefined` when the object does not exist.
   */
  getObjectContentType(path: string): Promise<string | undefined>;

  getSignedUploadUrl(params: {
    path: string;
    ttlSeconds: number;
    sha256Hash: string;
    contentType: string;
    contentLength: number;
  }): Promise<string>;

  deleteFiles(paths: string[]): Promise<void>;
}

// Keys per S3 DeleteObjects request. The API hard limit is 1000; 900 leaves a
// margin. Exported so callers that batch their own deletes can size a batch to
// exactly one request instead of duplicating the number.
export const S3_DELETE_OBJECTS_CHUNK_SIZE = 900;

/**
 * Access keys, or (S3 only) a credentials provider for IAM role auth. Omitted
 * means the deployment's default credentials, e.g. the AWS default chain.
 * Azure reads the keys as account name and account key.
 */
export type StorageCredentials =
  | { type: "keys"; accessKeyId: string; secretAccessKey: string }
  | { type: "role"; provider: NonNullable<S3ClientConfig["credentials"]> };

/** Access keys when both are set, else undefined (default credentials). */
export function storageKeys(
  accessKeyId: string | undefined,
  secretAccessKey: string | undefined,
): StorageCredentials | undefined {
  return accessKeyId !== undefined && secretAccessKey !== undefined
    ? { type: "keys", accessKeyId, secretAccessKey }
    : undefined;
}

export class StorageServiceFactory {
  /**
   * Get an instance of the StorageService
   * @param params.credentials - Access keys or IAM role credentials; see StorageCredentials
   * @param params.bucketName - Bucket name to store files
   * @param params.endpoint - Endpoint - Endpoint to an S3 compatible API (or Azure Blob Storage)
   * @param params.externalEndpoint - External endpoint to replace the internal endpoint in the signed URL.
   * @param params.region - Region in which the bucket resides
   * @param params.forcePathStyle - Add bucket name into the path instead of the domain name. Mainly used for MinIO.
   * @param params.useAzureBlob - Use Azure Blob Storage instead of S3
   * @param params.useOCIObjectStorage - Use OCI Object Storage instead of S3
   * @param params.useGoogleCloudStorage - Use Google Cloud Storage instead of S3
   * @param params.googleCloudCredentials - Google Cloud Storage credentials JSON string or path to credentials file
   * @param params.awsSse - Server-side encryption method (e.g., "aws:kms")
   * @param params.awsSseKmsKeyId - SSE KMS Key ID when using KMS encryption
   * @param params.logSlowDownAsWarning - Log S3 SlowDown as a warning. Set only when the caller escalates to an error after its own retries are spent.
   * @param params.maxAttempts - Maximum AWS SDK attempts for each S3 operation.
   * @param params.connectionValidation - Optional connection-time DNS/IP validation for user-controlled endpoints.
   * @param params.s3RequestTimeoutMs - Optional S3 HTTP request deadline; timeout rejects the request.
   * @param params.sendContentMd5 - S3 only: send Content-MD5 on object and part writes. Set for customer buckets, which may use Object Lock.
   */
  public static getInstance(params: {
    credentials: StorageCredentials | undefined;
    bucketName: string;
    endpoint: string | undefined;
    externalEndpoint?: string | undefined;
    region: string | undefined;
    forcePathStyle: boolean;
    useAzureBlob?: boolean;
    useGoogleCloudStorage?: boolean;
    useOCIObjectStorage?: boolean;
    googleCloudCredentials?: string;
    awsSse: string | undefined;
    awsSseKmsKeyId: string | undefined;
    logSlowDownAsWarning?: boolean;
    maxAttempts?: number;
    connectionValidation?: OutboundUrlConnectionValidationOptions;
    s3RequestTimeoutMs?: number;
    sendContentMd5?: boolean;
  }): StorageService {
    if (
      params.useAzureBlob !== undefined
        ? params.useAzureBlob
        : env.LANGFUSE_USE_AZURE_BLOB === "true"
    ) {
      return new AzureBlobStorageService(params);
    }
    if (
      params.useGoogleCloudStorage !== undefined
        ? params.useGoogleCloudStorage
        : env.LANGFUSE_USE_GOOGLE_CLOUD_STORAGE === "true"
    ) {
      // connectionValidation is not applied to GCS: the endpoint is always
      // Google's, never user-supplied. Only env-selected (Langfuse-owned)
      // storage falls back to LANGFUSE_GOOGLE_CLOUD_STORAGE_CREDENTIALS;
      // callers that select GCS explicitly (blob storage integrations) get
      // exactly the credentials they pass, or ADC when none.
      const googleParams = {
        ...params,
        googleCloudCredentials:
          params.useGoogleCloudStorage !== undefined
            ? params.googleCloudCredentials
            : params.googleCloudCredentials ||
              env.LANGFUSE_GOOGLE_CLOUD_STORAGE_CREDENTIALS,
      };
      return new GoogleCloudStorageService(googleParams);
    }
    if (
      params.useOCIObjectStorage !== undefined
        ? params.useOCIObjectStorage
        : env.LANGFUSE_USE_OCI_NATIVE_OBJECT_STORAGE === "true"
    ) {
      // Same as GCS above: OCI is currently deployment-configured internal
      // storage only, not a user-controlled blob integration endpoint.
      return new OCIObjectStorageService(params);
    }
    return new S3StorageService(params);
  }
}

const azureContainersExists: Record<string, boolean> = {};
class AzureBlobStorageService implements StorageService {
  readonly canOverrideResponseHeaders = true;
  private client: ContainerClient;
  private container: string;
  private externalEndpoint: string | undefined;

  constructor(params: {
    credentials: StorageCredentials | undefined;
    bucketName: string;
    endpoint: string | undefined;
    externalEndpoint?: string | undefined;
    region: string | undefined;
    forcePathStyle: boolean;
    connectionValidation?: OutboundUrlConnectionValidationOptions;
  }) {
    const { credentials, endpoint, externalEndpoint } = params;
    const { accessKeyId, secretAccessKey } =
      credentials?.type === "keys"
        ? credentials
        : { accessKeyId: undefined, secretAccessKey: undefined };
    if (!accessKeyId || !secretAccessKey || !endpoint) {
      throw new Error(
        `Endpoint, account and account key must be configured to use Azure Blob Storage`,
      );
    }

    this.externalEndpoint = externalEndpoint;
    const sharedKeyCredential = new StorageSharedKeyCredential(
      accessKeyId,
      secretAccessKey,
    );
    const pipeline = createAzureBlobPipeline(
      sharedKeyCredential,
      params.connectionValidation,
    );

    const blobServiceClient = new BlobServiceClient(endpoint, pipeline);
    this.container = params.bucketName;
    this.client = blobServiceClient.getContainerClient(this.container);
  }

  private async createContainerIfNotExists(): Promise<void> {
    // Skip container existence check if environment variable is set
    if (env.LANGFUSE_AZURE_SKIP_CONTAINER_CHECK === "true") {
      return;
    }

    try {
      if (azureContainersExists[this.container]) {
        return; // Container already exists, no need to create it again
      }
      await this.client.createIfNotExists();
      azureContainersExists[this.container] = true; // Mark container as created
      logger.info(`Azure Blob Storage container ${this.container} created`);
    } catch (err) {
      logger.error(
        `Failed to create Azure Blob Storage container ${this.container}`,
        err,
      );
      handleStorageError(err, "create Azure Blob Storage container");
    }
  }

  public async uploadFile(params: UploadFile): Promise<void> {
    const { fileName, fileType, data, partSize, queueSize } = params;
    try {
      await this.createContainerIfNotExists();

      const blockBlobClient = this.client.getBlockBlobClient(fileName);

      if (typeof data === "string" || data instanceof Uint8Array) {
        // Content length is in bytes, not UTF-16 code units.
        const body =
          typeof data === "string" ? Buffer.from(data, "utf8") : data;
        await blockBlobClient.upload(body, body.byteLength, {
          blobHTTPHeaders: { blobContentType: fileType },
        });
      } else if (data instanceof Readable) {
        // bufferSize controls the block size (default 8MB supports ~800GB files)
        const bufferSize = partSize ?? 8 * 1024 * 1024; // Default 8MB per block
        const maxConcurrency = queueSize ?? 5; // Default value

        await blockBlobClient.uploadStream(data, bufferSize, maxConcurrency, {
          blobHTTPHeaders: { blobContentType: fileType },
        });
      } else {
        throw new TypeError(
          "Unsupported data type. Must be Readable, string or bytes.",
        );
      }

      return;
    } catch (err) {
      logger.error(
        `Failed to upload file to Azure Blob Storage ${fileName}`,
        err,
      );
      handleStorageError(err, "upload file to Azure Blob Storage");
    }
  }

  public async uploadFileBuffered(
    params: UploadFileBuffered,
  ): Promise<UploadPartStats | undefined> {
    // Azure has no per-part retry knob — its SDK pipeline owns retries — so
    // maxPartAttempts has no effect here. Warn so an operator isn't surprised.
    if (params.maxPartAttempts !== undefined) {
      logger.warn(
        `Azure blob upload for ${params.fileName}: maxPartAttempts is set but has no effect on the Azure path (SDK manages retries)`,
      );
    }
    // partSizeBytes -> block size, maxConcurrentParts -> upload concurrency.
    // Azure rejects a stageBlock larger than BLOCK_BLOB_MAX_STAGE_BLOCK_BYTES
    // (4000 MiB). The shared tuning bound allows up to 5 GiB (S3's per-part max),
    // so clamp here to keep the Azure path within its own limit and warn.
    const AZURE_MAX_BLOCK_BYTES = 4000 * 1024 * 1024;
    let partSize = params.partSizeBytes;
    if (partSize > AZURE_MAX_BLOCK_BYTES) {
      logger.warn(
        `Azure blob upload for ${params.fileName}: partSizeBytes ${partSize} exceeds Azure's per-block max ${AZURE_MAX_BLOCK_BYTES}; clamping to the max`,
      );
      partSize = AZURE_MAX_BLOCK_BYTES;
    }
    await this.uploadFile({
      fileName: params.fileName,
      fileType: params.fileType,
      data: params.data,
      partSize,
      queueSize: params.maxConcurrentParts,
    });
    return undefined; // Azure does not produce part-level stats.
  }

  public async uploadWithSignedUrl(
    params: UploadWithSignedUrl,
  ): Promise<{ signedUrl: string }> {
    const { fileName, data, fileType, expiresInSeconds } = params;
    try {
      await this.uploadFile({ fileName, data, fileType });

      return {
        signedUrl: await this.getSignedUrl(fileName, expiresInSeconds, false),
      };
    } catch (err) {
      logger.error(
        `Failed to upload file to Azure Blob Storage ${fileName}`,
        err,
      );
      handleStorageError(err, "upload file to Azure Blob Storage");
    }
  }

  public async uploadJson(
    path: string,
    body: Record<string, unknown>[],
  ): Promise<void> {
    await this.createContainerIfNotExists();

    const blockBlobClient = this.client.getBlockBlobClient(path);
    // Content length is in bytes, not UTF-16 code units.
    const content = Buffer.from(JSON.stringify(body), "utf8");
    try {
      await blockBlobClient.upload(content, content.byteLength);
    } catch (err) {
      logger.error(`Failed to upload JSON to Azure Blob Storage ${path}`, err);
      handleStorageError(err, "upload JSON to Azure Blob Storage");
    }
  }

  private async streamToString(
    readableStream: NodeJS.ReadableStream,
  ): Promise<string> {
    return new Promise((resolve, reject) => {
      const chunks: Buffer[] = [];
      readableStream.on("data", (data) => {
        chunks.push(Buffer.isBuffer(data) ? data : Buffer.from(data));
      });
      readableStream.on("end", () => {
        resolve(Buffer.concat(chunks).toString("utf-8"));
      });
      readableStream.on("error", reject);
    });
  }

  public async download(path: string): Promise<string> {
    try {
      await this.createContainerIfNotExists();

      const blobClient = this.client.getBlobClient(path);
      const downloadResponse = await blobClient.download();
      if (!downloadResponse.readableStreamBody) {
        throw Error("No stream body available");
      }
      return this.streamToString(downloadResponse.readableStreamBody);
    } catch (err) {
      logger.error(
        `Failed to download file from Azure Blob Storage ${path}`,
        err,
      );
      handleStorageError(err, "download file from Azure Blob Storage");
    }
  }

  public async downloadBytes(path: string): Promise<Uint8Array> {
    try {
      await this.createContainerIfNotExists();
      const response = await this.client.getBlobClient(path).download();
      if (!response.readableStreamBody) throw Error("No stream body available");
      return storageBodyToBytes(response.readableStreamBody);
    } catch (err) {
      logger.error(
        `Failed to download bytes from Azure Blob Storage ${path}`,
        err,
      );
      handleStorageError(err, "download bytes from Azure Blob Storage");
    }
  }

  public async downloadStream(path: string): Promise<Readable> {
    try {
      await this.createContainerIfNotExists();
      const response = await this.client.getBlobClient(path).download();
      if (!response.readableStreamBody) throw Error("No stream body available");
      return storageBodyToReadable(response.readableStreamBody);
    } catch (err) {
      logger.error(
        `Failed to stream file from Azure Blob Storage ${path}`,
        err,
      );
      handleStorageError(err, "stream file from Azure Blob Storage");
    }
  }

  public async deleteFiles(paths: string[]): Promise<void> {
    await backOff(() => this.deleteFileNonRetrying(paths), {
      numOfAttempts: 3,
    });
  }

  async deleteFileNonRetrying(paths: string[]): Promise<void> {
    try {
      await this.createContainerIfNotExists();

      await Promise.all(
        paths.map(async (path) => {
          const blobClient = this.client.getBlobClient(path);
          await blobClient.deleteIfExists();
        }),
      );
    } catch (err) {
      logger.error(
        `Failed to delete files from Azure Blob Storage ${paths}`,
        err,
      );
      handleStorageError(err, "delete files from Azure Blob Storage");
    }
  }

  public async listFiles(
    prefix: string,
  ): Promise<{ file: string; createdAt: Date }[]> {
    try {
      await this.createContainerIfNotExists();

      const result = this.client.listBlobsFlat({ prefix });
      const files = [];
      for await (const blob of result) {
        if (blob.name.startsWith(prefix)) {
          files.push({
            file: blob.name,
            createdAt: blob?.properties?.createdOn ?? new Date(),
          });
          if (files.length >= env.LANGFUSE_S3_LIST_MAX_KEYS) {
            break;
          }
        }
      }
      return files;
    } catch (err) {
      logger.error(
        `Failed to list files from Azure Blob Storage ${prefix}`,
        err,
      );
      handleStorageError(err, "list files from Azure Blob Storage");
    }
  }

  public async listFilePage(params: {
    prefix: string;
    continuationToken?: string;
  }): Promise<StorageFilePage> {
    try {
      await this.createContainerIfNotExists();
      const page = await this.client
        .listBlobsFlat({ prefix: params.prefix })
        .byPage({
          continuationToken: params.continuationToken,
          maxPageSize: env.LANGFUSE_S3_LIST_MAX_KEYS,
        })
        .next();
      if (page.done || !page.value) return { files: [] };

      const files: StorageFilePage["files"] = [];
      for (const blob of page.value.segment.blobItems) {
        if (blob.name.startsWith(params.prefix)) {
          files.push({
            file: blob.name,
            createdAt: blob.properties?.createdOn ?? new Date(),
          });
        }
      }
      return {
        files,
        continuationToken: page.value.continuationToken || undefined,
      };
    } catch (err) {
      logger.error(
        `Failed to list files from Azure Blob Storage ${params.prefix}`,
        err,
      );
      handleStorageError(err, "list files from Azure Blob Storage");
    }
  }

  public async getSignedUrl(
    fileName: string,
    ttlSeconds: number,
    asAttachment?: boolean,
    responseContentType?: string,
  ): Promise<string> {
    try {
      await this.createContainerIfNotExists();

      const blockBlobClient = this.client.getBlockBlobClient(fileName);
      let url = await blockBlobClient.generateSasUrl({
        permissions: BlobSASPermissions.parse("r"),
        expiresOn: new Date(Date.now() + ttlSeconds * 1000),
        contentDisposition: asAttachment
          ? attachmentContentDisposition(fileName)
          : undefined,
        contentType: responseContentType,
      });

      // Replace internal endpoint with external endpoint if configured
      if (this.externalEndpoint && url.includes(this.client.url)) {
        url = url.replace(this.client.url, this.externalEndpoint);
      }

      return url;
    } catch (err) {
      logger.error(
        `Failed to generate presigned URL for Azure Blob Storage ${fileName}`,
        err,
      );
      handleStorageError(err, "generate presigned URL for Azure Blob Storage");
    }
  }

  public async getObjectContentLength(
    path: string,
  ): Promise<number | undefined> {
    try {
      await this.createContainerIfNotExists();
      const properties = await this.client.getBlobClient(path).getProperties();
      return properties.contentLength;
    } catch (err) {
      logger.error(`Failed to read Azure Blob Storage metadata ${path}`, err);
      handleStorageError(err, "read Azure Blob Storage metadata");
    }
  }

  public async getObjectContentType(path: string): Promise<string | undefined> {
    try {
      await this.createContainerIfNotExists();
      const properties = await this.client.getBlobClient(path).getProperties();
      return properties.contentType;
    } catch (err) {
      if (isObjectNotFoundError(err)) return undefined;
      logger.error(`Failed to read Azure Blob Storage metadata ${path}`, err);
      handleStorageError(err, "read Azure Blob Storage metadata");
    }
  }

  public async getSignedUploadUrl(params: {
    path: string;
    ttlSeconds: number;
    sha256Hash: string;
    contentType: string;
    contentLength: number;
  }): Promise<string> {
    const { path, ttlSeconds, contentType } = params;
    try {
      await this.createContainerIfNotExists();

      const blockBlobClient = this.client.getBlockBlobClient(path);
      let url = await blockBlobClient.generateSasUrl({
        permissions: BlobSASPermissions.parse("w"),
        expiresOn: new Date(Date.now() + ttlSeconds * 1000),
        contentType: contentType,
      });

      // Replace internal endpoint with external endpoint if configured
      if (this.externalEndpoint && url.includes(this.client.url)) {
        url = url.replace(this.client.url, this.externalEndpoint);
      }

      return url;
    } catch (err) {
      logger.error(
        `Failed to generate presigned upload URL for Azure Blob Storage ${path}`,
        err,
      );
      handleStorageError(
        err,
        "generate presigned upload URL for Azure Blob Storage",
      );
    }
  }
}

class S3StorageService implements StorageService {
  readonly canOverrideResponseHeaders = true;
  private client: S3Client;
  private signedUrlClient: S3Client;
  private bucketName: string;
  private awsSse: string | undefined;
  private awsSseKmsKeyId: string | undefined;
  private logSlowDownAsWarning: boolean;

  constructor(params: {
    credentials: StorageCredentials | undefined;
    bucketName: string;
    endpoint: string | undefined;
    externalEndpoint?: string | undefined;
    region: string | undefined;
    forcePathStyle: boolean;
    awsSse: string | undefined;
    awsSseKmsKeyId: string | undefined;
    logSlowDownAsWarning?: boolean;
    maxAttempts?: number;
    connectionValidation?: OutboundUrlConnectionValidationOptions;
    s3RequestTimeoutMs?: number;
    sendContentMd5?: boolean;
  }) {
    // Undefined uses the default chain; a role provider never falls back to it
    const credentials =
      params.credentials?.type === "role"
        ? params.credentials.provider
        : params.credentials && {
            accessKeyId: params.credentials.accessKeyId,
            secretAccessKey: params.credentials.secretAccessKey,
          };

    const requestHandler = createS3RequestHandler(
      params.connectionValidation,
      params.s3RequestTimeoutMs,
    );
    const region =
      params.region === undefined
        ? undefined
        : normalizeBlobStorageRegion(params.region);
    // `auto` is a real region for S3-compatible stores such as Cloudflare R2,
    // but not for Amazon S3. There, sign for us-east-1 and let the SDK follow
    // S3's redirect (`x-amz-bucket-region`) to the bucket's actual region.
    const isAutoRegionOnAws =
      region?.toLowerCase() === "auto" && !params.endpoint;
    const clientRegion = isAutoRegionOnAws ? "us-east-1" : region;

    // Create the main client for S3 operations using the internal endpoint
    this.client = new S3Client({
      credentials,
      endpoint: params.endpoint,
      region: clientRegion,
      forcePathStyle: params.forcePathStyle,
      followRegionRedirects: isAutoRegionOnAws,
      // Restore pre-v3.729 default so CompleteMultipartUpload doesn't send a
      // composite CRC32 header, which GCS's S3-compat layer rejects with 412.
      requestChecksumCalculation: "WHEN_REQUIRED",
      responseChecksumValidation: "WHEN_REQUIRED",
      requestHandler,
      maxAttempts: params.maxAttempts,
    });

    if (params.sendContentMd5) addS3ContentMd5Middleware(this.client);
    addS3DiagnosticsMiddleware(this.client, {
      bucketName: params.bucketName,
      endpoint: params.endpoint,
      region,
      forcePathStyle: params.forcePathStyle,
    });

    // Create a separate client for generating presigned URLs
    // If an external endpoint is provided, use it for the URL client
    // Otherwise, use the same client for both operations
    this.signedUrlClient = params.externalEndpoint
      ? new S3Client({
          credentials,
          endpoint: params.externalEndpoint,
          region,
          forcePathStyle: params.forcePathStyle,
          requestChecksumCalculation: "WHEN_REQUIRED",
          responseChecksumValidation: "WHEN_REQUIRED",
          requestHandler,
        })
      : this.client;

    this.bucketName = params.bucketName;
    this.awsSse = params.awsSse;
    this.awsSseKmsKeyId = params.awsSseKmsKeyId;
    this.logSlowDownAsWarning = params.logSlowDownAsWarning ?? false;
  }

  /**
   * SlowDown is a warning only when this client was built for a caller that
   * escalates once its own retry budget is spent. Every other client keeps
   * error, so a persistent throttle still pages.
   */
  private logClientFailure(
    message: string,
    err: unknown,
    fields?: Record<string, unknown>,
  ): void {
    // A caller-initiated cancellation (AbortError) is not a client failure.
    const log =
      (this.logSlowDownAsWarning && isS3SlowDownError(err)) ||
      (err instanceof Error && err.name === "AbortError")
        ? logger.warn
        : logger.error;
    if (fields) {
      log(message, { error: err, ...fields });
      return;
    }
    log(message, err);
  }

  private addSSEToParams<T>(params: Record<string, unknown>): T {
    return {
      ...params,
      ...buildS3SseParams({
        serverSideEncryption: this.awsSse,
        sseKmsKeyId: this.awsSseKmsKeyId,
      }),
    } as T;
  }

  public async uploadFile({
    fileName,
    fileType,
    data,
    partSize,
    queueSize,
  }: UploadFile): Promise<void> {
    try {
      await new Upload({
        client: this.client,
        params: this.addSSEToParams<PutObjectCommandInput>({
          Bucket: this.bucketName,
          Key: fileName,
          Body: data,
          ContentType: fileType,
        }),
        // When partSize is undefined lib-storage falls back to 5 MiB, capping a
        // single object at ~48.83 GiB (5 MiB × 10,000 parts). Callers uploading
        // large objects must pass an explicit partSize to raise that ceiling.
        partSize: partSize,
        queueSize: queueSize,
      }).done();

      return;
    } catch (err) {
      this.logClientFailure(`Failed to upload file to ${fileName}`, err);
      handleStorageError(err, "upload file to S3");
    }
  }

  public async uploadFileBuffered({
    fileName,
    fileType,
    data,
    partSizeBytes,
    maxConcurrentParts,
    maxPartAttempts,
    stats,
  }: UploadFileBuffered): Promise<UploadPartStats | undefined> {
    if (env.LANGFUSE_S3_UPLOAD_ENABLE_BUFFERED !== "true") {
      // Forward the caller's own part size and concurrency instead of a global
      // default. lib-storage otherwise falls back to 5 MiB parts, capping a
      // single object at ~48.83 GiB (5 MiB × 10,000 parts) and silently
      // truncating larger exports; and leaving queueSize undefined lets it
      // buffer partSize × 4 per upload, unbounded across concurrent callers.
      // Peak memory is now partSize × queueSize, both caller-controlled.
      await this.uploadFile({
        fileName,
        fileType,
        data,
        partSize: partSizeBytes,
        queueSize:
          maxConcurrentParts ?? env.LANGFUSE_S3_UPLOAD_MAX_CONCURRENT_PARTS,
      });
      return undefined;
    }

    const strategy = new S3ChunkedUploadStrategy({
      client: this.client,
      bucket: this.bucketName,
      key: fileName,
      contentType: fileType,
      sseConfig: {
        serverSideEncryption: this.awsSse,
        sseKmsKeyId: this.awsSseKmsKeyId,
      },
    });

    const uploader = new BufferedStreamUploader({
      strategy,
      partSizeBytes,
      maxPartAttempts:
        maxPartAttempts ?? env.LANGFUSE_S3_UPLOAD_MAX_PART_ATTEMPTS,
      maxConcurrentParts:
        maxConcurrentParts ?? env.LANGFUSE_S3_UPLOAD_MAX_CONCURRENT_PARTS,
      key: fileName,
      stats,
    });

    try {
      return await uploader.upload(data);
    } catch (err) {
      this.logClientFailure(
        `Failed to upload file (buffered) to ${fileName}`,
        err,
      );
      handleStorageError(err, "upload file to S3 (buffered)");
    }
  }

  public async uploadWithSignedUrl({
    fileName,
    fileType,
    data,
    expiresInSeconds,
    partSize,
    queueSize,
  }: UploadWithSignedUrl): Promise<{ signedUrl: string }> {
    try {
      await this.uploadFile({ fileName, data, fileType, partSize, queueSize });

      const signedUrl = await this.getSignedUrl(fileName, expiresInSeconds);

      return { signedUrl };
    } catch (err) {
      this.logClientFailure(`Failed to upload file to ${fileName}`, err);
      handleStorageError(err, "upload file to S3 or generate signed URL");
    }
  }

  public async uploadJson(path: string, body: Record<string, unknown>[]) {
    const putCommand = new PutObjectCommand(
      this.addSSEToParams({
        Bucket: this.bucketName,
        Key: path,
        Body: JSON.stringify(body),
        ContentType: "application/json",
      }),
    );

    try {
      await this.client.send(putCommand);
    } catch (err) {
      this.logClientFailure(`Failed to upload JSON to S3 ${path}`, err);
      handleStorageError(err, "upload JSON to S3");
    }
  }

  public async download(path: string): Promise<string> {
    const getCommand = new GetObjectCommand({
      Bucket: this.bucketName,
      Key: path,
    });

    try {
      const response = await this.client.send(getCommand);
      return (await response.Body?.transformToString()) ?? "";
    } catch (err) {
      this.logClientFailure(`Failed to download file from S3 ${path}`, err);
      handleStorageError(err, "download file from S3");
    }
  }

  public async downloadBytes(path: string): Promise<Uint8Array> {
    try {
      const response = await this.client.send(
        new GetObjectCommand({ Bucket: this.bucketName, Key: path }),
      );
      return storageBodyToBytes(response.Body);
    } catch (err) {
      this.logClientFailure(`Failed to download bytes from S3 ${path}`, err);
      handleStorageError(err, "download bytes from S3");
    }
  }

  public async downloadStream(path: string): Promise<Readable> {
    try {
      const response = await this.client.send(
        new GetObjectCommand({ Bucket: this.bucketName, Key: path }),
      );
      return storageBodyToReadable(response.Body);
    } catch (err) {
      this.logClientFailure(`Failed to stream file from S3 ${path}`, err);
      handleStorageError(err, "stream file from S3");
    }
  }

  public async listFiles(
    prefix: string,
  ): Promise<{ file: string; createdAt: Date }[]> {
    const listCommand = new ListObjectsV2Command({
      Bucket: this.bucketName,
      Prefix: prefix,
      MaxKeys: env.LANGFUSE_S3_LIST_MAX_KEYS,
    });

    try {
      const response = await this.client.send(listCommand);
      return (
        response.Contents?.flatMap((file) =>
          file.Key
            ? [{ file: file.Key, createdAt: file.LastModified ?? new Date() }]
            : [],
        ) ?? []
      );
    } catch (err) {
      this.logClientFailure(`Failed to list files from S3 ${prefix}`, err);
      handleStorageError(err, "list files from S3");
    }
  }

  public async listFilePage(params: {
    prefix: string;
    continuationToken?: string;
  }): Promise<StorageFilePage> {
    try {
      const response = await this.client.send(
        new ListObjectsV2Command({
          Bucket: this.bucketName,
          Prefix: params.prefix,
          MaxKeys: env.LANGFUSE_S3_LIST_MAX_KEYS,
          ContinuationToken: params.continuationToken,
        }),
      );
      return {
        files:
          response.Contents?.flatMap((file) =>
            file.Key
              ? [
                  {
                    file: file.Key,
                    createdAt: file.LastModified ?? new Date(),
                  },
                ]
              : [],
          ) ?? [],
        continuationToken: response.IsTruncated
          ? response.NextContinuationToken
          : undefined,
      };
    } catch (err) {
      this.logClientFailure(
        `Failed to list files from S3 ${params.prefix}`,
        err,
      );
      handleStorageError(err, "list files from S3");
    }
  }

  public async getSignedUrl(
    fileName: string,
    ttlSeconds: number,
    asAttachment = true,
    responseContentType?: string,
  ): Promise<string> {
    try {
      return getSignedUrl(
        this.signedUrlClient,
        new GetObjectCommand({
          Bucket: this.bucketName,
          Key: fileName,
          ResponseContentDisposition: asAttachment
            ? attachmentContentDisposition(fileName)
            : undefined,
          ResponseContentType: responseContentType,
        }),
        { expiresIn: ttlSeconds },
      );
    } catch (err) {
      this.logClientFailure(
        `Failed to generate presigned URL for ${fileName}`,
        err,
      );
      handleStorageError(err, "generate signed URL");
    }
  }

  public async getObjectContentLength(
    path: string,
  ): Promise<number | undefined> {
    try {
      const response = await this.client.send(
        new HeadObjectCommand({
          Bucket: this.bucketName,
          Key: path,
        }),
      );
      return response.ContentLength;
    } catch (err) {
      this.logClientFailure(`Failed to read S3 object metadata ${path}`, err);
      handleStorageError(err, "read S3 object metadata");
    }
  }

  public async getObjectContentType(path: string): Promise<string | undefined> {
    try {
      const response = await this.client.send(
        new HeadObjectCommand({
          Bucket: this.bucketName,
          Key: path,
        }),
      );
      return response.ContentType;
    } catch (err) {
      if (isObjectNotFoundError(err)) return undefined;
      this.logClientFailure(`Failed to read S3 object metadata ${path}`, err);
      handleStorageError(err, "read S3 object metadata");
    }
  }

  public async deleteFiles(paths: string[]): Promise<void> {
    await backOff(() => this.deleteFilesNonRetrying(paths), {
      numOfAttempts: 3,
    });
  }

  async deleteFilesNonRetrying(paths: string[]): Promise<void> {
    const chunkSize = S3_DELETE_OBJECTS_CHUNK_SIZE;
    const chunks = [];

    for (let i = 0; i < paths.length; i += chunkSize) {
      chunks.push(paths.slice(i, i + chunkSize));
    }

    try {
      for (const chunk of chunks) {
        const command = new DeleteObjectsCommand({
          Bucket: this.bucketName,
          // Unset keeps the SDK default (CRC32). Some S3-compatible stores
          // reject CRC32 with 400 MissingContentMD5 and need "MD5", which the
          // SDK sends as the legacy Content-MD5 header, e.g. MinIO before
          // RELEASE.2025-02-03 (langfuse/langfuse-k8s#356).
          ChecksumAlgorithm: env.LANGFUSE_S3_DELETE_OBJECTS_CHECKSUM_ALGORITHM,
          Delete: {
            Objects: chunk.map((path) => ({ Key: path })),
            Quiet: true,
          },
        });
        const result = await this.client.send(command);
        if (result?.Errors && result?.Errors?.length > 0) {
          const errors = result.Errors.map((e) => e.Key).join(", ");
          logger.error(`Failed to delete files from S3: ${errors} `, {
            errors: result.Errors,
            files: chunk,
          });
          throw new Error(`Failed to delete files from S3: ${errors}`);
        }
      }
    } catch (err) {
      this.logClientFailure(`Failed to delete files from S3`, err, {
        files: paths,
      });
      handleStorageError(err, "delete files from S3");
    }
  }

  public async getSignedUploadUrl(params: {
    path: string;
    ttlSeconds: number;
    sha256Hash: string;
    contentType: string;
    contentLength: number;
  }): Promise<string> {
    const { path, ttlSeconds, contentType, contentLength, sha256Hash } = params;

    return getSignedUrl(
      this.signedUrlClient,
      new PutObjectCommand(
        this.addSSEToParams({
          Bucket: this.bucketName,
          Key: path,
          ContentType: contentType,
          ChecksumSHA256: sha256Hash,
          ContentLength: contentLength,
        }),
      ),
      {
        expiresIn: ttlSeconds,
        signableHeaders: new Set(["content-type", "content-length"]),
        unhoistableHeaders: new Set(["x-amz-checksum-sha256"]),
      },
    );
  }
}

class GoogleCloudStorageService implements StorageService {
  readonly canOverrideResponseHeaders = true;
  private storage: Storage;
  private bucket: Bucket;

  constructor(params: { bucketName: string; googleCloudCredentials?: string }) {
    if (params.googleCloudCredentials) {
      try {
        const authClient = createGoogleCloudStorageAuthClient(
          params.googleCloudCredentials,
        );
        this.storage = new Storage({
          universeDomain: env.GOOGLE_CLOUD_UNIVERSE_DOMAIN,
          authClient,
        });
        // V4 signing reads the signer email from GoogleAuth.getCredentials(),
        // which only knows it for JSON credentials, not a wrapped authClient.
        this.storage.authClient.jsonContent = {
          client_email: authClient.email,
        };
      } catch (err) {
        logger.error("Failed to parse Google Cloud Storage credentials", err);
        throw new Error("Failed to initialize Google Cloud Storage");
      }
    } else {
      // Application Default Credentials (environment variables or instance metadata)
      this.storage = new Storage({
        universeDomain: env.GOOGLE_CLOUD_UNIVERSE_DOMAIN,
      });
    }

    this.bucket = this.storage.bucket(params.bucketName);
  }

  public async uploadFile({
    fileName,
    fileType,
    data,
  }: UploadFile): Promise<void> {
    try {
      const file = this.bucket.file(fileName);
      const options = {
        contentType: fileType,
        resumable: false,
      };

      if (typeof data === "string") {
        await file.save(data, options);
        return;
      } else if (data instanceof Uint8Array) {
        await file.save(Buffer.from(data), options);
        return;
      } else if (data instanceof Readable) {
        await pipeline(data, file.createWriteStream(options));
        return;
      }

      throw new Error(
        "Unsupported data type. Must be Readable, string or bytes.",
      );
    } catch (err) {
      logger.error(
        `Failed to upload file to Google Cloud Storage ${fileName}`,
        err,
      );
      handleStorageError(err, "upload file to Google Cloud Storage");
    }
  }

  public async uploadFileBuffered(
    params: UploadFileBuffered,
  ): Promise<UploadPartStats | undefined> {
    await this.uploadFile({
      fileName: params.fileName,
      fileType: params.fileType,
      data: params.data,
    });
    return undefined; // GCS does not produce part-level stats.
  }

  public async uploadWithSignedUrl({
    fileName,
    fileType,
    data,
    expiresInSeconds,
  }: UploadWithSignedUrl): Promise<{ signedUrl: string }> {
    try {
      await this.uploadFile({ fileName, data, fileType });
      const signedUrl = await this.getSignedUrl(fileName, expiresInSeconds);
      return { signedUrl };
    } catch (err) {
      logger.error(
        `Failed to upload file to Google Cloud Storage ${fileName}`,
        err,
      );
      handleStorageError(err, "upload file to Google Cloud Storage");
    }
  }

  public async uploadJson(
    path: string,
    body: Record<string, unknown>[],
  ): Promise<void> {
    try {
      const file = this.bucket.file(path);
      const content = JSON.stringify(body);

      await file.save(content, {
        contentType: "application/json",
        resumable: false,
      });
    } catch (err) {
      logger.error(
        `Failed to upload JSON to Google Cloud Storage ${path}`,
        err,
      );
      handleStorageError(err, "upload JSON to Google Cloud Storage");
    }
  }

  public async download(path: string): Promise<string> {
    try {
      const file = this.bucket.file(path);
      const [content] = await file.download();

      return content.toString();
    } catch (err) {
      logger.error(
        `Failed to download file from Google Cloud Storage ${path}`,
        err,
      );
      handleStorageError(err, "download file from Google Cloud Storage");
    }
  }

  public async downloadBytes(path: string): Promise<Uint8Array> {
    try {
      const [content] = await this.bucket.file(path).download();
      return new Uint8Array(content);
    } catch (err) {
      logger.error(
        `Failed to download bytes from Google Cloud Storage ${path}`,
        err,
      );
      handleStorageError(err, "download bytes from Google Cloud Storage");
    }
  }

  public async downloadStream(path: string): Promise<Readable> {
    try {
      const stream = this.bucket.file(path).createReadStream();
      // createReadStream() only sends the request once the stream is read and
      // reports a missing object or an auth failure as a stream error. Wait for
      // the first chunk so callers get a rejection before they commit to a
      // response status.
      await waitUntilReadable(stream);
      return stream;
    } catch (err) {
      logger.error(
        `Failed to stream file from Google Cloud Storage ${path}`,
        err,
      );
      handleStorageError(err, "stream file from Google Cloud Storage");
    }
  }

  public async listFiles(
    prefix: string,
  ): Promise<{ file: string; createdAt: Date }[]> {
    try {
      const [files] = await this.bucket.getFiles({
        prefix,
        maxResults: env.LANGFUSE_S3_LIST_MAX_KEYS,
      });

      return files.map((file) => ({
        file: file.name,
        createdAt: new Date(file.metadata.timeCreated ?? new Date()),
      }));
    } catch (err) {
      logger.error(
        `Failed to list files from Google Cloud Storage ${prefix}`,
        err,
      );
      handleStorageError(err, "list files from Google Cloud Storage");
    }
  }

  public async listFilePage(params: {
    prefix: string;
    continuationToken?: string;
  }): Promise<StorageFilePage> {
    try {
      const [files, nextQuery] = await this.bucket.getFiles({
        prefix: params.prefix,
        maxResults: env.LANGFUSE_S3_LIST_MAX_KEYS,
        pageToken: params.continuationToken,
        autoPaginate: false,
      });
      return {
        files: files.map((file) => ({
          file: file.name,
          createdAt: new Date(file.metadata.timeCreated ?? new Date()),
        })),
        continuationToken: nextQuery?.pageToken || undefined,
      };
    } catch (err) {
      logger.error(
        `Failed to list files from Google Cloud Storage ${params.prefix}`,
        err,
      );
      handleStorageError(err, "list files from Google Cloud Storage");
    }
  }

  public async getSignedUrl(
    fileName: string,
    ttlSeconds: number,
    asAttachment = false,
    responseContentType?: string,
  ): Promise<string> {
    return backOff(
      () =>
        this.getSignedUrlNonRetrying(
          fileName,
          ttlSeconds,
          asAttachment,
          responseContentType,
        ),
      { numOfAttempts: 3 },
    );
  }

  async getSignedUrlNonRetrying(
    fileName: string,
    ttlSeconds: number,
    asAttachment = false,
    responseContentType?: string,
  ): Promise<string> {
    try {
      const file = this.bucket.file(fileName);

      const options: GetSignedUrlConfig = {
        version: "v4",
        action: "read",
        expires: Date.now() + ttlSeconds * 1000,
      };

      if (asAttachment) {
        options.responseDisposition = attachmentContentDisposition(fileName);
      }
      if (responseContentType) {
        options.responseType = responseContentType;
      }

      const [url] = await file.getSignedUrl(options);
      return url;
    } catch (err) {
      logger.error(
        `Failed to generate signed URL for Google Cloud Storage ${fileName}`,
        err,
      );
      handleStorageError(err, "generate signed URL for Google Cloud Storage");
    }
  }

  public async getObjectContentLength(
    path: string,
  ): Promise<number | undefined> {
    try {
      const [metadata] = await this.bucket.file(path).getMetadata();
      const contentLength = Number(metadata.size);
      return Number.isFinite(contentLength) ? contentLength : undefined;
    } catch (err) {
      logger.error(`Failed to read Google Cloud Storage metadata ${path}`, err);
      handleStorageError(err, "read Google Cloud Storage metadata");
    }
  }

  public async getObjectContentType(path: string): Promise<string | undefined> {
    try {
      const [metadata] = await this.bucket.file(path).getMetadata();
      return metadata.contentType;
    } catch (err) {
      if (isObjectNotFoundError(err)) return undefined;
      logger.error(`Failed to read Google Cloud Storage metadata ${path}`, err);
      handleStorageError(err, "read Google Cloud Storage metadata");
    }
  }

  public async getSignedUploadUrl(params: {
    path: string;
    ttlSeconds: number;
    sha256Hash: string;
    contentType: string;
    contentLength: number;
  }): Promise<string> {
    return backOff(() => this.getSignedUploadUrlNonRetrying(params), {
      numOfAttempts: 3,
    });
  }

  async getSignedUploadUrlNonRetrying(params: {
    path: string;
    ttlSeconds: number;
    sha256Hash: string;
    contentType: string;
    contentLength: number;
  }): Promise<string> {
    const { path, ttlSeconds, contentType } = params;

    try {
      const file = this.bucket.file(path);

      const options: GetSignedUrlConfig = {
        version: "v4",
        action: "write",
        expires: Date.now() + ttlSeconds * 1000,
        contentType,
        extensionHeaders: {
          "Content-Length": params.contentLength.toString(),
        },
      };

      const [url] = await file.getSignedUrl(options);
      return url;
    } catch (err) {
      logger.error(
        `Failed to generate signed upload URL for Google Cloud Storage ${path}`,
        err,
      );
      handleStorageError(
        err,
        "generate signed upload URL for Google Cloud Storage",
      );
    }
  }

  public async deleteFiles(paths: string[]): Promise<void> {
    try {
      await Promise.all(
        paths.map(async (path) => {
          const file = this.bucket.file(path);
          await file.delete({ ignoreNotFound: true });
        }),
      );
    } catch (err) {
      logger.error(`Failed to delete files from Google Cloud Storage`, err);
      handleStorageError(err, "delete files from Google Cloud Storage");
    }
  }
}

class OCIObjectStorageService implements StorageService {
  // Pre-authenticated request links take response-header overrides such as
  // `httpResponseContentType` only as query parameters the request does not
  // sign, so a link holder can strip them:
  // https://docs.oracle.com/en-us/iaas/Content/Object/Tasks/usingpreauthenticatedrequests_topic-Working_with_PreAuthenticated_Requests.htm
  readonly canOverrideResponseHeaders = false;
  private client?: objectstorage.ObjectStorageClient;
  private clientInit: Promise<void>;
  private bucketName: string;
  private externalEndpoint?: string;
  private namespaceName = "";

  constructor(params: {
    bucketName: string;
    endpoint: string | undefined;
    externalEndpoint?: string | undefined;
    region: string | undefined;
  }) {
    this.bucketName = params.bucketName;
    this.externalEndpoint = params.externalEndpoint;
    this.clientInit = this.initClient(params);
  }

  private async initClient(params: { endpoint?: string; region?: string }) {
    let provider: common.AuthenticationDetailsProvider;
    switch (env.LANGFUSE_OCI_AUTH_TYPE) {
      case "workload_identity": {
        provider =
          new common.OkeWorkloadIdentityAuthenticationDetailsProvider.OkeWorkloadIdentityAuthenticationDetailsProviderBuilder().build();

        break;
      }

      case "instance_principal": {
        provider =
          await new common.InstancePrincipalsAuthenticationDetailsProviderBuilder().build();

        break;
      }

      case "resource_principal": {
        provider =
          common.ResourcePrincipalAuthenticationDetailsProvider.builder();

        break;
      }

      case "oci_profile": {
        provider = new common.ConfigFileAuthenticationDetailsProvider(
          env.LANGFUSE_OCI_CONFIG_FILE,
          env.LANGFUSE_OCI_CONFIG_PROFILE,
        );

        break;
      }

      case "session_token": {
        provider = new common.SessionAuthDetailProvider(
          env.LANGFUSE_OCI_CONFIG_FILE,
          env.LANGFUSE_OCI_CONFIG_PROFILE,
        );

        break;
      }

      default:
        throw new Error(
          "OCI auth not configured: set LANGFUSE_OCI_AUTH_TYPE to " +
            "'workload_identity' | 'instance_principal' | 'resource_principal' | 'oci_profile' | 'session_token'",
        );
    }

    this.client = new objectstorage.ObjectStorageClient({
      authenticationDetailsProvider: provider,
    });

    const regionId = params.region?.trim();
    if (regionId) this.client.region = common.Region.fromRegionId(regionId);
    const endpoint = params.endpoint?.trim();
    if (endpoint) this.client.endpoint = endpoint;
  }

  private async ensureClient() {
    await this.clientInit;
    if (!this.client)
      throw new Error("OCI ObjectStorage client failed to initialize");
    return this.client;
  }

  private async ensureNamespace(): Promise<string> {
    if (this.namespaceName) return this.namespaceName;
    const client = await this.ensureClient();
    const nsResp = await client.getNamespace({});
    this.namespaceName = nsResp.value ?? "";
    return this.namespaceName;
  }

  private async getClientAndNamespace(): Promise<{
    client: objectstorage.ObjectStorageClient;
    namespaceName: string;
  }> {
    const client = await this.ensureClient();
    const namespaceName = await this.ensureNamespace(); // uses the same client init + cached namespace
    return { client, namespaceName };
  }

  private async streamToString(
    readable: any, // could be many shapes, so use `any`
  ): Promise<string> {
    if (!readable) return "";

    // Helper: convert many chunk shapes to Buffer
    const toBuffer = (chunk: any): Buffer => {
      if (Buffer.isBuffer(chunk)) return chunk;
      if (typeof chunk === "string") return Buffer.from(chunk, "utf8");
      if (chunk instanceof ArrayBuffer) return Buffer.from(chunk);
      // TypedArray / DataView
      if (ArrayBuffer.isView(chunk)) {
        return Buffer.from(
          (chunk as Uint8Array).buffer,
          (chunk as any).byteOffset ?? 0,
          (chunk as any).byteLength ?? undefined,
        );
      }
      // Fallback: try Buffer.from (may throw)
      return Buffer.from(chunk);
    };

    // 1) Node.js Readable (EventEmitter style)
    if (
      typeof readable.on === "function" &&
      typeof readable.read !== "undefined"
    ) {
      return await new Promise<string>((resolve, reject) => {
        const chunks: Buffer[] = [];
        readable.on("data", (chunk: any) => {
          try {
            chunks.push(toBuffer(chunk));
          } catch (_err) {
            // if conversion fails, push as Buffer of stringified chunk
            chunks.push(Buffer.from(String(chunk)));
          }
        });
        readable.on("error", (err: any) => reject(err));
        readable.on("end", () => {
          resolve(Buffer.concat(chunks).toString("utf8"));
        });
      });
    }

    // 2) WHATWG ReadableStream (browser / some fetch-like APIs)
    if (typeof readable.getReader === "function") {
      const reader = readable.getReader();
      const chunks: Buffer[] = [];
      try {
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          chunks.push(toBuffer(value));
        }
        return Buffer.concat(chunks).toString("utf8");
      } finally {
        // safe to close reader if available
        try {
          if (reader.releaseLock) reader.releaseLock();
        } catch (_err) {
          // intentionally ignore releaseLock errors
        }
      }
    }

    // 3) Buffer / Uint8Array / ArrayBuffer direct
    if (Buffer.isBuffer(readable)) return readable.toString("utf8");
    if (readable instanceof Uint8Array)
      return Buffer.from(readable).toString("utf8");
    if (readable instanceof ArrayBuffer)
      return Buffer.from(readable).toString("utf8");

    // 4) Blob (browser)
    if (typeof Blob !== "undefined" && readable instanceof Blob) {
      const ab = await readable.arrayBuffer();
      return Buffer.from(ab).toString("utf8");
    }

    // 5) Async iterable (some stream implementations)
    if (typeof readable[Symbol.asyncIterator] === "function") {
      const chunks: Buffer[] = [];
      for await (const chunk of readable) {
        chunks.push(toBuffer(chunk));
      }
      return Buffer.concat(chunks).toString("utf8");
    }

    // 6) Synchronous iterable
    if (typeof readable[Symbol.iterator] === "function") {
      const chunks: Buffer[] = [];
      for (const chunk of readable) {
        chunks.push(toBuffer(chunk));
      }
      return Buffer.concat(chunks).toString("utf8");
    }

    // 7) Fallback: try string conversion
    try {
      return String(readable);
    } catch (_err) {
      // If all else fails, throw a helpful error
      throw new TypeError("Unsupported body type passed to streamToString");
    }
  }
  public async uploadFile({
    fileName,
    fileType,
    data,
    partSize,
    queueSize,
  }: UploadFile): Promise<void> {
    try {
      const { client, namespaceName } = await this.getClientAndNamespace();
      const uploadManager = new OciUploadManager(client, {
        partSize: partSize ?? 20 * 1024 * 1024,
        maxConcurrentUploads: queueSize ?? 5,
      });

      // UploadManager in the OCI SDK expects content shaped as one of:
      // { blob }, { filePath }, or { stream }.
      // To work reliably in Node, always provide { stream }.
      const stream = (() => {
        if (typeof data === "string") {
          return Readable.from([data]);
        }
        if (data instanceof Readable) {
          return data;
        }
        return Readable.from([Buffer.from(data)]);
      })();

      const contentLength = (() => {
        if (typeof data === "string") {
          return Buffer.byteLength(data);
        }
        if (data instanceof Uint8Array) {
          return data.byteLength;
        }
        return undefined;
      })();

      await uploadManager.upload({
        requestDetails: {
          namespaceName,
          bucketName: this.bucketName,
          objectName: fileName,
          contentType: fileType,
          ...(contentLength ? { contentLength } : {}),
        },
        content: { stream },
      });

      return;
    } catch (err) {
      logger.error(
        `Failed to upload file to OCI Object Storage  ${fileName}`,
        err,
      );
      handleStorageError(err, "upload file to OCI Object Storage ");
    }
  }

  public async uploadFileBuffered({
    fileName,
    fileType,
    data,
    partSizeBytes,
    maxConcurrentParts,
    // maxPartAttempts omitted: OCI's UploadManager owns retries, no per-part knob.
  }: UploadFileBuffered): Promise<UploadPartStats | undefined> {
    // queueSize maps to UploadManager.maxConcurrentUploads (undefined => OCI's 5).
    await this.uploadFile({
      fileName,
      fileType,
      data,
      partSize: partSizeBytes,
      queueSize: maxConcurrentParts,
    });
    return undefined; // OCI does not produce part-level stats.
  }

  public async uploadWithSignedUrl({
    fileName,
    fileType,
    data,
    expiresInSeconds,
    partSize,
    queueSize,
  }: UploadWithSignedUrl): Promise<{ signedUrl: string }> {
    try {
      await this.uploadFile({ fileName, data, fileType, partSize, queueSize });

      const signedUrl = await this.getSignedUrl(fileName, expiresInSeconds);

      return { signedUrl };
    } catch (err) {
      logger.error(
        `Failed to upload file to OCI Object Storage  ${fileName}`,
        err,
      );
      handleStorageError(
        err,
        "upload file to OCI Object Storage  or generate signed URL",
      );
    }
  }

  public async uploadJson(path: string, body: Record<string, unknown>[]) {
    try {
      const { client, namespaceName } = await this.getClientAndNamespace();
      const jsonString = JSON.stringify(body);
      const req: objectstorage.requests.PutObjectRequest = {
        namespaceName,
        bucketName: this.bucketName,
        objectName: path,
        contentLength: Buffer.byteLength(jsonString),
        putObjectBody: Readable.from([jsonString]),
        contentType: "application/json",
      };
      await client.putObject(req);
    } catch (err) {
      logger.error(`Failed to upload JSON to OCI Object Storage ${path}`, err);
      handleStorageError(err, "upload JSON to OCI Object Storage ");
    }
  }

  public async download(path: string): Promise<string> {
    try {
      const { client, namespaceName } = await this.getClientAndNamespace();
      const req: objectstorage.requests.GetObjectRequest = {
        namespaceName,
        bucketName: this.bucketName,
        objectName: path,
      };
      const response = await client.getObject(req);
      const bodyStream = (response as any).value as
        | NodeJS.ReadableStream
        | undefined;
      return await this.streamToString(bodyStream);
    } catch (err) {
      logger.error(
        `Failed to download file from OCI Object Storage  ${path}`,
        err,
      );
      handleStorageError(err, "download file from OCI Object Storage ");
    }
  }

  public async downloadBytes(path: string): Promise<Uint8Array> {
    try {
      const { client, namespaceName } = await this.getClientAndNamespace();
      const response = await client.getObject({
        namespaceName,
        bucketName: this.bucketName,
        objectName: path,
      });
      return storageBodyToBytes((response as any).value);
    } catch (err) {
      logger.error(
        `Failed to download bytes from OCI Object Storage ${path}`,
        err,
      );
      handleStorageError(err, "download bytes from OCI Object Storage");
    }
  }

  public async downloadStream(path: string): Promise<Readable> {
    try {
      const { client, namespaceName } = await this.getClientAndNamespace();
      const response = await client.getObject({
        namespaceName,
        bucketName: this.bucketName,
        objectName: path,
      });
      return storageBodyToReadable((response as any).value);
    } catch (err) {
      logger.error(
        `Failed to stream file from OCI Object Storage ${path}`,
        err,
      );
      handleStorageError(err, "stream file from OCI Object Storage");
    }
  }

  public async listFiles(
    prefix: string,
  ): Promise<{ file: string; createdAt: Date }[]> {
    try {
      const { client, namespaceName } = await this.getClientAndNamespace();
      const req: objectstorage.requests.ListObjectsRequest = {
        namespaceName,
        bucketName: this.bucketName,
        prefix,
        // Object summaries only carry `name` unless asked for more.
        fields: "name,timeCreated",
      };
      const resp = await client.listObjects(req);
      const objects = ((resp as any).listObjects?.objects ?? []) as Array<{
        name?: string;
        timeCreated?: Date | string;
      }>;
      return (
        objects.flatMap((obj) =>
          obj.name
            ? [
                {
                  file: obj.name,
                  createdAt: obj.timeCreated
                    ? new Date(obj.timeCreated as any)
                    : new Date(),
                },
              ]
            : [],
        ) ?? []
      );
    } catch (err) {
      logger.error(
        `Failed to list files from OCI Object Storage  ${prefix}`,
        err,
      );
      handleStorageError(err, "list files from OCI Object Storage ");
    }
  }

  public async listFilePage(params: {
    prefix: string;
    continuationToken?: string;
  }): Promise<StorageFilePage> {
    try {
      const { client, namespaceName } = await this.getClientAndNamespace();
      const req: objectstorage.requests.ListObjectsRequest = {
        namespaceName,
        bucketName: this.bucketName,
        prefix: params.prefix,
        fields: "name,timeCreated",
        limit: env.LANGFUSE_S3_LIST_MAX_KEYS,
        start: params.continuationToken,
      };
      const resp = await client.listObjects(req);
      const listed = (resp as any).listObjects as
        | {
            objects?: Array<{ name?: string; timeCreated?: Date | string }>;
            nextStartWith?: string;
          }
        | undefined;
      return {
        files:
          listed?.objects?.flatMap((obj) =>
            obj.name
              ? [
                  {
                    file: obj.name,
                    createdAt: obj.timeCreated
                      ? new Date(obj.timeCreated as any)
                      : new Date(),
                  },
                ]
              : [],
          ) ?? [],
        continuationToken: listed?.nextStartWith || undefined,
      };
    } catch (err) {
      logger.error(
        `Failed to list files from OCI Object Storage  ${params.prefix}`,
        err,
      );
      handleStorageError(err, "list files from OCI Object Storage ");
    }
  }

  public async getSignedUrl(
    fileName: string,
    ttlSeconds: number,
    asAttachment = true,
    responseContentType?: string,
  ): Promise<string> {
    try {
      const { client, namespaceName } = await this.getClientAndNamespace();
      const expiresOn = new Date(Date.now() + ttlSeconds * 1000);
      const req: objectstorage.requests.CreatePreauthenticatedRequestRequest = {
        namespaceName,
        bucketName: this.bucketName,
        createPreauthenticatedRequestDetails: {
          name: `read-${fileName}-${Date.now()}`,
          accessType: "ObjectRead" as any,
          objectName: fileName,
          timeExpires: expiresOn as any,
        } as any,
      };
      const resp = await client.createPreauthenticatedRequest(req);
      const accessUri = (resp.preauthenticatedRequest as any)
        .accessUri as string;
      const base = this.externalEndpoint ?? client.endpoint;

      if (!base) {
        throw new Error(
          "Cannot build PAR URL: no externalEndpoint configured and client.endpoint is empty",
        );
      }
      const baseUrl = new URL(base);
      const parUrl = new URL(accessUri, baseUrl);
      // Response-header overrides on a PAR are unsigned query parameters, so a
      // requested override only adds a download hint the link holder can strip.
      if (asAttachment || responseContentType) {
        parUrl.searchParams.set("download", "1");
      }
      const url = parUrl.toString();
      return url;
    } catch (err) {
      logger.error(
        `Failed to generate presigned URL (PAR) for OCI Object Storage  ${fileName}`,
        err,
      );
      handleStorageError(err, "generate signed URL for OCI Object Storage ");
    }
  }

  public async getObjectContentLength(
    path: string,
  ): Promise<number | undefined> {
    try {
      const { client, namespaceName } = await this.getClientAndNamespace();
      const response = await client.headObject({
        namespaceName,
        bucketName: this.bucketName,
        objectName: path,
      });
      return response.contentLength;
    } catch (err) {
      logger.error(`Failed to read OCI Object Storage metadata ${path}`, err);
      handleStorageError(err, "read OCI Object Storage metadata");
    }
  }

  public async getObjectContentType(path: string): Promise<string | undefined> {
    try {
      const { client, namespaceName } = await this.getClientAndNamespace();
      const response = await client.headObject({
        namespaceName,
        bucketName: this.bucketName,
        objectName: path,
      });
      return response.contentType;
    } catch (err) {
      if (isObjectNotFoundError(err)) return undefined;
      logger.error(`Failed to read OCI Object Storage metadata ${path}`, err);
      handleStorageError(err, "read OCI Object Storage metadata");
    }
  }

  public async deleteFiles(paths: string[]): Promise<void> {
    try {
      const { client, namespaceName } = await this.getClientAndNamespace();
      for (const p of paths) {
        const req: objectstorage.requests.DeleteObjectRequest = {
          namespaceName,
          bucketName: this.bucketName,
          objectName: p,
        } as any;
        await client.deleteObject(req as any);
      }
    } catch (err) {
      logger.error(`Failed to delete files from OCI Object Storage `, {
        error: err,
        files: paths,
      });
      handleStorageError(err, "delete files from OCI Object Storage ");
    }
  }

  public async getSignedUploadUrl(params: {
    path: string;
    ttlSeconds: number;
    sha256Hash: string;
    contentType: string;
    contentLength: number;
  }): Promise<string> {
    const { path, ttlSeconds } = params;
    try {
      const { client, namespaceName } = await this.getClientAndNamespace();
      const expiresOn = new Date(Date.now() + ttlSeconds * 1000);
      const req: objectstorage.requests.CreatePreauthenticatedRequestRequest = {
        namespaceName,
        bucketName: this.bucketName,
        createPreauthenticatedRequestDetails: {
          name: `write-${path}-${Date.now()}`,
          accessType: "ObjectWrite" as any,
          objectName: path,
          timeExpires: expiresOn as any,
        } as any,
      };
      const resp = await client.createPreauthenticatedRequest(req);
      const accessUri = (resp.preauthenticatedRequest as any)
        .accessUri as string;
      const base = this.externalEndpoint ?? client.endpoint;

      if (!base) {
        throw new Error(
          "Cannot build PAR URL: no externalEndpoint configured and client.endpoint is empty",
        );
      }
      const baseUrl = new URL(base);
      const url = new URL(accessUri, baseUrl).toString();
      return url;
    } catch (err) {
      logger.error(
        `Failed to generate presigned upload URL (PAR) for OCI Object Storage  ${path}`,
        err,
      );
      handleStorageError(
        err,
        "generate presigned upload URL for OCI Object Storage ",
      );
    }
  }
}
