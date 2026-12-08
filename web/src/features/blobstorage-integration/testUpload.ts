import {
  StorageServiceFactory,
  assertGcsBlobStorageBucketAllowed,
  blobStorageEndpointConnectionValidationOptions,
  classifyCustomerFault,
  logger,
  storageKeys,
  validateBlobStorageBucketHost,
  validateBlobStorageEndpoint,
  type CustomerFaultReason,
} from "@langfuse/shared/src/server";
import { CrossAccountRoleError } from "@langfuse/shared/src/server/ee/customerRoleAuth/customerRoleCredentials";
import { createBlobStorageRoleCredentials } from "@langfuse/shared/src/server/ee/storageRoleAuth/blobStorageRoleCredentials";
import { decrypt } from "@langfuse/shared/encryption";
import {
  BlobStorageIntegrationType,
  GCS_USE_DEFAULT_CREDENTIALS,
  InvalidRequestError,
  StorageIntegrationAuthType,
} from "@langfuse/shared";
import { isSameStorageDestination } from "@/src/features/automations/destinationUrl";
import { env } from "@/src/env.mjs";

const TEST_UPLOAD_TIMEOUT_MS = 10_000;

/** The destination and credentials to test, before or after they are saved. */
export type BlobStorageTestUploadConfig = {
  type: BlobStorageIntegrationType;
  bucketName: string;
  endpoint: string | null;
  region: string;
  prefix: string;
  forcePathStyle: boolean;
  authType: StorageIntegrationAuthType;
  roleArn: string | null;
  accessKeyId: string | null;
  // Plain text. Null reuses the stored secret when the upsert would keep it;
  // GCS_USE_DEFAULT_CREDENTIALS means keyless GCS.
  secretAccessKey: string | null;
};

/** The persisted row the config may inherit its secret and external ID from. */
export type BlobStorageTestUploadStoredRow = {
  type: BlobStorageIntegrationType;
  bucketName: string;
  endpoint: string | null;
  accessKeyId: string | null;
  secretAccessKey: string | null; // encrypted
  externalId: string | null; // encrypted
};

type BlobStorageTestUploadFaultReason = CustomerFaultReason | "invalid_config";

export type BlobStorageTestUploadResult =
  | { outcome: "success"; testFileName: string; signedUrl?: string }
  // The config is wrong: the customer must change it before it can work.
  | {
      outcome: "customer_fault";
      reason: BlobStorageTestUploadFaultReason;
      error: unknown;
    }
  // Anything else (DNS, timeout, provider 5xx, cross-account role): the same
  // config may work on retry.
  | { outcome: "transient"; error: unknown };

export class BlobStorageTestUploadTimeoutError extends Error {
  constructor(timeoutMs: number) {
    super(`Test upload timed out after ${timeoutMs / 1000} seconds`);
    this.name = "BlobStorageTestUploadTimeoutError";
  }
}

// Which providers can read each other's stored secret. S3 and S3-compatible
// share the access key shape; an Azure account key and a GCS JSON key do not.
export function secretFamily(type: BlobStorageIntegrationType) {
  switch (type) {
    case BlobStorageIntegrationType.S3:
    case BlobStorageIntegrationType.S3_COMPATIBLE:
      return "s3";
    case BlobStorageIntegrationType.AZURE_BLOB_STORAGE:
      return "azure";
    case BlobStorageIntegrationType.GOOGLE_CLOUD_STORAGE:
      return "gcs";
    default: {
      const _exhaustive: never = type;
      _exhaustive;
      return null;
    }
  }
}

// A stored secret is reused only within its credential family and for the
// destination it was entered for, the same rule the save path applies.
function resolveSecret(
  config: BlobStorageTestUploadConfig,
  stored: BlobStorageTestUploadStoredRow | null,
): string | undefined {
  const submitted = config.secretAccessKey?.trim() || null;
  if (submitted === GCS_USE_DEFAULT_CREDENTIALS) return undefined;
  if (submitted) return submitted;
  if (
    stored?.secretAccessKey &&
    secretFamily(stored.type) === secretFamily(config.type) &&
    isSameStorageDestination(stored, {
      type: config.type,
      bucketName: config.bucketName,
      endpoint: config.endpoint,
      accessKeyId: config.accessKeyId,
    })
  ) {
    return decrypt(stored.secretAccessKey);
  }
  return undefined;
}

function classifyTestUploadError(
  error: unknown,
): BlobStorageTestUploadResult & { outcome: "customer_fault" | "transient" } {
  // STS on Langfuse's side failed, not the customer's role.
  if (error instanceof CrossAccountRoleError) {
    return { outcome: "transient", error };
  }
  const reason = classifyCustomerFault(error);
  if (reason) return { outcome: "customer_fault", reason, error };
  if (error instanceof InvalidRequestError) {
    return { outcome: "customer_fault", reason: "invalid_config", error };
  }
  return { outcome: "transient", error };
}

async function uploadAndDeleteTestFile(params: {
  projectId: string;
  orgId: string;
  config: BlobStorageTestUploadConfig;
  stored: BlobStorageTestUploadStoredRow | null;
}) {
  const { projectId, orgId, config, stored } = params;
  const { type, bucketName, endpoint, region, prefix, forcePathStyle } = config;

  if (endpoint) {
    await validateBlobStorageEndpoint(endpoint);
    await validateBlobStorageBucketHost({
      type,
      endpoint,
      bucketName,
      forcePathStyle,
    });
  }

  const secretAccessKey = resolveSecret(config, stored);
  const isGcs = type === BlobStorageIntegrationType.GOOGLE_CLOUD_STORAGE;
  // GCS: secret = customer service account JSON key; none = the deployment's
  // default credentials, which only allowlisted buckets get.
  const gcsServiceAccountKey = isGcs ? secretAccessKey : undefined;
  if (isGcs && !gcsServiceAccountKey) {
    assertGcsBlobStorageBucketAllowed(bucketName);
  }

  const usesRole = config.authType === StorageIntegrationAuthType.ROLE_ARN;
  const keys = isGcs
    ? undefined
    : storageKeys(config.accessKeyId || undefined, secretAccessKey);
  // Without keys the S3 client falls back to the deployment's own identity,
  // which only self-hosted S3 integrations may use.
  const canUseHostCredentials =
    !env.NEXT_PUBLIC_LANGFUSE_CLOUD_REGION &&
    type === BlobStorageIntegrationType.S3;
  if (!isGcs && !usesRole && !keys && !canUseHostCredentials) {
    throw new InvalidRequestError(
      "Access Key ID and Secret Access Key are required",
    );
  }

  const storageService = StorageServiceFactory.getInstance({
    credentials: usesRole
      ? {
          type: "role",
          provider: createBlobStorageRoleCredentials({
            projectId,
            orgId,
            roleArn: config.roleArn,
            externalId: stored?.externalId ?? null,
            bucketName,
            prefix,
            region,
          }),
        }
      : keys,
    bucketName,
    endpoint: endpoint || undefined,
    region: region || undefined,
    forcePathStyle: forcePathStyle || false,
    useAzureBlob: type === BlobStorageIntegrationType.AZURE_BLOB_STORAGE,
    useGoogleCloudStorage: isGcs,
    useOCIObjectStorage: false, // Not supported in blob storage integration
    googleCloudCredentials: gcsServiceAccountKey,
    awsSse: undefined,
    awsSseKmsKeyId: undefined,
    externalEndpoint: undefined,
    connectionValidation: blobStorageEndpointConnectionValidationOptions(),
    sendContentMd5: true,
  });

  const timestamp = new Date().toISOString().replace(/[:.]/g, "-");
  const testFileName = `${prefix || ""}langfuse-validation-test-${timestamp}.txt`;
  const testContent = `Langfuse blob storage validation test
Project ID: ${projectId}
Timestamp: ${new Date().toISOString()}
Configuration: ${type} storage
This file can be safely deleted.`;

  // Keyless GCS skips the signed URL: V4 signing needs a private key, which
  // ADC identities (e.g. GKE metadata) don't have, and the export itself never
  // signs. A GCS key can sign. IAM role sessions cannot read objects, so a
  // signed URL would not open.
  const testFile = {
    fileName: testFileName,
    fileType: "text/plain",
    data: testContent,
  };
  let signedUrl: string | undefined;
  if ((isGcs && !gcsServiceAccountKey) || usesRole) {
    await storageService.uploadFile(testFile);
  } else {
    ({ signedUrl } = await storageService.uploadWithSignedUrl({
      ...testFile,
      expiresInSeconds: 3600, // 1 hour
    }));
  }

  // Best-effort cleanup, a missing delete permission must not fail validation.
  try {
    await storageService.deleteFiles([testFileName]);
  } catch (deleteError) {
    logger.warn(
      `Failed to delete blob storage validation test file ${testFileName}`,
      deleteError,
    );
  }

  return { testFileName, signedUrl };
}

/**
 * Uploads and deletes a test file with the given config, after the endpoint
 * and bucket-host SSRF checks. Never throws: failures come back classified as
 * customer fault or transient. On timeout the upload keeps running in the
 * background and still cleans up after itself.
 */
export async function runBlobStorageTestUpload(params: {
  projectId: string;
  orgId: string;
  config: BlobStorageTestUploadConfig;
  stored: BlobStorageTestUploadStoredRow | null;
  timeoutMs?: number;
}): Promise<BlobStorageTestUploadResult> {
  const timeoutMs = params.timeoutMs ?? TEST_UPLOAD_TIMEOUT_MS;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const { testFileName, signedUrl } = await Promise.race([
      uploadAndDeleteTestFile(params),
      new Promise<never>((_, reject) => {
        timer = setTimeout(
          () => reject(new BlobStorageTestUploadTimeoutError(timeoutMs)),
          timeoutMs,
        );
      }),
    ]);
    return { outcome: "success", testFileName, signedUrl };
  } catch (error) {
    return classifyTestUploadError(error);
  } finally {
    clearTimeout(timer);
  }
}
