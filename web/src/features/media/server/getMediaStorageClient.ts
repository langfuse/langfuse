import { env } from "@/src/env.mjs";
import {
  resolveMediaStorageEndpoints,
  type StorageService,
  StorageServiceFactory,
  storageKeys,
} from "@langfuse/shared/src/server";

// Media rows record their own bucket, and one process can serve rows from
// several buckets (e.g. after a bucket migration), so clients are per bucket.
const mediaStorageClients = new Map<string, StorageService>();

export const getMediaStorageServiceClient = (
  bucketName: string,
): StorageService => {
  const cachedClient = mediaStorageClients.get(bucketName);
  if (cachedClient) return cachedClient;

  const endpoints = resolveMediaStorageEndpoints({
    endpoint: env.LANGFUSE_S3_MEDIA_UPLOAD_ENDPOINT,
    internalEndpoint: env.LANGFUSE_S3_MEDIA_UPLOAD_INTERNAL_ENDPOINT,
  });
  const client = StorageServiceFactory.getInstance({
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
  });
  mediaStorageClients.set(bucketName, client);
  return client;
};
