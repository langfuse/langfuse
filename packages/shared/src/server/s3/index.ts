import { env } from "../../env";
import { EncryptingStorageService } from "../ee/encryption/encryptingStorageService";
import { assertEncryptionConfig } from "../ee/encryption/policy";
import {
  StorageService,
  StorageServiceFactory,
  storageKeys,
} from "../services/StorageService";

export { S3_DELETE_OBJECTS_CHUNK_SIZE } from "../services/StorageService";

let s3MediaStorageClient: StorageService;
let s3EventStorageClient: StorageService;

export function resolveMediaStorageEndpoints(params: {
  endpoint: string | undefined;
  internalEndpoint: string | undefined;
}) {
  return {
    endpoint: params.internalEndpoint ?? params.endpoint,
    externalEndpoint: params.internalEndpoint ? params.endpoint : undefined,
  };
}

export const getS3MediaStorageClient = (bucketName: string): StorageService => {
  if (!s3MediaStorageClient) {
    const endpoints = resolveMediaStorageEndpoints({
      endpoint: env.LANGFUSE_S3_MEDIA_UPLOAD_ENDPOINT,
      internalEndpoint: env.LANGFUSE_S3_MEDIA_UPLOAD_INTERNAL_ENDPOINT,
    });
    s3MediaStorageClient = StorageServiceFactory.getInstance({
      bucketName,
      credentials: storageKeys(
        env.LANGFUSE_S3_MEDIA_UPLOAD_ACCESS_KEY_ID,
        env.LANGFUSE_S3_MEDIA_UPLOAD_SECRET_ACCESS_KEY,
      ),
      ...endpoints,
      region: env.LANGFUSE_S3_MEDIA_UPLOAD_REGION,
      forcePathStyle: env.LANGFUSE_S3_MEDIA_UPLOAD_FORCE_PATH_STYLE === "true",
      awsSse: env.LANGFUSE_S3_MEDIA_UPLOAD_SSE,
      awsSseKmsKeyId: env.LANGFUSE_S3_MEDIA_UPLOAD_SSE_KMS_KEY_ID,
      s3RequestTimeoutMs: env.LANGFUSE_S3_MEDIA_UPLOAD_REQUEST_TIMEOUT_MS,
    });
  }
  return s3MediaStorageClient;
};

/**
 * Storage client for the ingestion event bucket. Callers share this
 * configuration and keep their own instance. Every event-bucket client is
 * built here. With LANGFUSE_S3_EVENT_UPLOAD_ENCRYPTION_ENABLED (EE), it is
 * wrapped to encrypt objects on upload and decrypt them on download;
 * otherwise it is the plain client, and encrypted objects cannot be read.
 *
 * SlowDown is logged as a warning. Ingestion and OTEL jobs escalate to an
 * error once their BullMQ attempts are spent. `s3RequestTimeoutMs` bounds each
 * S3 HTTP request for callers that hold a shared resource while uploading.
 */
export function createEventUploadStorageService(
  bucketName: string,
  options?: { maxAttempts?: number; s3RequestTimeoutMs?: number },
): StorageService {
  const storage = StorageServiceFactory.getInstance({
    bucketName,
    credentials: storageKeys(
      env.LANGFUSE_S3_EVENT_UPLOAD_ACCESS_KEY_ID,
      env.LANGFUSE_S3_EVENT_UPLOAD_SECRET_ACCESS_KEY,
    ),
    endpoint: env.LANGFUSE_S3_EVENT_UPLOAD_ENDPOINT,
    region: env.LANGFUSE_S3_EVENT_UPLOAD_REGION,
    forcePathStyle: env.LANGFUSE_S3_EVENT_UPLOAD_FORCE_PATH_STYLE === "true",
    awsSse: env.LANGFUSE_S3_EVENT_UPLOAD_SSE,
    awsSseKmsKeyId: env.LANGFUSE_S3_EVENT_UPLOAD_SSE_KMS_KEY_ID,
    logSlowDownAsWarning: true,
    maxAttempts: options?.maxAttempts,
    s3RequestTimeoutMs: options?.s3RequestTimeoutMs,
  });
  if (env.LANGFUSE_S3_EVENT_UPLOAD_ENCRYPTION_ENABLED !== "true") {
    return storage;
  }
  // Web and worker run this at startup; it also stops a process that skipped
  // startup from creating a client without the key or license.
  assertEncryptionConfig();
  return new EncryptingStorageService(storage, {
    rejectPlaintext:
      env.LANGFUSE_S3_EVENT_UPLOAD_ENCRYPTION_REJECT_PLAINTEXT === "true",
  });
}

export const getS3EventStorageClient = (bucketName: string): StorageService => {
  if (!s3EventStorageClient) {
    s3EventStorageClient = createEventUploadStorageService(bucketName);
  }
  return s3EventStorageClient;
};
