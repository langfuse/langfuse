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
type BlobStorageTestUploadConfig = {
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
type BlobStorageTestUploadStoredRow = {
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

type TestUploadParams = {
  projectId: string;
  orgId: string;
  config: BlobStorageTestUploadConfig;
  stored: BlobStorageTestUploadStoredRow | null;
};

type StorageService = ReturnType<typeof StorageServiceFactory.getInstance>;
type StorageServiceCredentials = Parameters<
  typeof StorageServiceFactory.getInstance
>[0]["credentials"];

class BlobStorageTestUploadTimeoutError extends Error {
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

// Without keys the S3 client signs with the deployment's own identity, so only
// self-hosted S3 may go keyless, and then never with a custom endpoint.
export const canUseHostCredentials = (type: BlobStorageIntegrationType) =>
  !env.NEXT_PUBLIC_LANGFUSE_CLOUD_REGION &&
  type === BlobStorageIntegrationType.S3;

const isGcsConfig = (config: BlobStorageTestUploadConfig) =>
  config.type === BlobStorageIntegrationType.GOOGLE_CLOUD_STORAGE;

const usesRoleAuth = (config: BlobStorageTestUploadConfig) =>
  config.authType === StorageIntegrationAuthType.ROLE_ARN;

// Drops what the save path drops: GCS always talks to Google and IAM role auth
// is Amazon S3 only, so neither keeps an endpoint or access key ID.
function normalizeConfig(
  config: BlobStorageTestUploadConfig,
): BlobStorageTestUploadConfig {
  const dropsEndpointAndKey = isGcsConfig(config) || usesRoleAuth(config);
  return {
    ...config,
    endpoint: dropsEndpointAndKey ? null : config.endpoint,
    accessKeyId: dropsEndpointAndKey
      ? null
      : config.accessKeyId?.trim() || null,
    forcePathStyle: usesRoleAuth(config) ? false : config.forcePathStyle,
  };
}

const isSavedDestination = (
  config: BlobStorageTestUploadConfig,
  stored: BlobStorageTestUploadStoredRow | null,
) => !!stored && isSameStorageDestination(stored, config);

// A stored secret is reused only within its credential family and for the
// destination it was entered for, the same rule the save path applies. The
// keyless GCS sentinel means "no secret" for every other type.
function resolveSecret(
  config: BlobStorageTestUploadConfig,
  stored: BlobStorageTestUploadStoredRow | null,
): string | undefined {
  const submitted = config.secretAccessKey?.trim() || null;
  if (submitted === GCS_USE_DEFAULT_CREDENTIALS) {
    if (isGcsConfig(config)) return undefined;
  } else if (submitted) {
    return submitted;
  }
  if (
    stored?.secretAccessKey &&
    secretFamily(stored.type) === secretFamily(config.type) &&
    isSavedDestination(config, stored)
  ) {
    return decrypt(stored.secretAccessKey);
  }
  return undefined;
}

async function assertSafeEndpoint(config: BlobStorageTestUploadConfig) {
  if (!config.endpoint) return;
  await validateBlobStorageEndpoint(config.endpoint);
  await validateBlobStorageBucketHost({
    type: config.type,
    endpoint: config.endpoint,
    bucketName: config.bucketName,
    forcePathStyle: config.forcePathStyle,
  });
}

function resolveCredentials({
  projectId,
  orgId,
  config,
  stored,
}: TestUploadParams): {
  credentials: StorageServiceCredentials;
  gcsServiceAccountKey?: string;
} {
  const secretAccessKey = resolveSecret(config, stored);

  if (isGcsConfig(config)) {
    // No key means the deployment's default credentials, which only
    // allowlisted buckets get.
    if (!secretAccessKey) assertGcsBlobStorageBucketAllowed(config.bucketName);
    // The GCS client treats a non-JSON string as a key *file path*; a customer
    // secret must never be read as one.
    if (secretAccessKey && !secretAccessKey.trim().startsWith("{")) {
      // Named so classifyCustomerFault reports a credentials fault.
      throw Object.assign(
        new Error("GCS credentials must be a service account JSON key"),
        { name: "InvalidGcsServiceAccountKey" },
      );
    }
    return { credentials: undefined, gcsServiceAccountKey: secretAccessKey };
  }

  if (usesRoleAuth(config)) {
    return {
      credentials: {
        type: "role",
        provider: createBlobStorageRoleCredentials({
          projectId,
          orgId,
          roleArn: config.roleArn,
          externalId: stored?.externalId ?? null,
          bucketName: config.bucketName,
          prefix: config.prefix,
          region: config.region,
        }),
      },
    };
  }

  const keys = storageKeys(config.accessKeyId || undefined, secretAccessKey);
  if (!keys && !canUseHostCredentials(config.type)) {
    throw new InvalidRequestError(
      "Access Key ID and Secret Access Key are required",
    );
  }
  return { credentials: keys };
}

function createTestStorageService(
  config: BlobStorageTestUploadConfig,
  credentials: StorageServiceCredentials,
  gcsServiceAccountKey: string | undefined,
) {
  return StorageServiceFactory.getInstance({
    credentials,
    bucketName: config.bucketName,
    endpoint: config.endpoint || undefined,
    region: config.region || undefined,
    forcePathStyle: config.forcePathStyle || false,
    useAzureBlob: config.type === BlobStorageIntegrationType.AZURE_BLOB_STORAGE,
    useGoogleCloudStorage: isGcsConfig(config),
    useOCIObjectStorage: false, // Not supported in blob storage integration
    googleCloudCredentials: gcsServiceAccountKey,
    awsSse: undefined,
    awsSseKmsKeyId: undefined,
    externalEndpoint: undefined,
    connectionValidation: blobStorageEndpointConnectionValidationOptions(),
    sendContentMd5: true,
  });
}

async function uploadTestFile(
  storageService: StorageService,
  params: {
    projectId: string;
    config: BlobStorageTestUploadConfig;
    signs: boolean;
  },
) {
  const { projectId, config } = params;
  const timestamp = new Date().toISOString().replace(/[:.]/g, "-");
  const testFile = {
    fileName: `${config.prefix || ""}langfuse-validation-test-${timestamp}.txt`,
    fileType: "text/plain",
    data: `Langfuse blob storage validation test
Project ID: ${projectId}
Timestamp: ${new Date().toISOString()}
Configuration: ${config.type} storage
This file can be safely deleted.`,
  };
  if (!params.signs) {
    await storageService.uploadFile(testFile);
    return { testFileName: testFile.fileName, signedUrl: undefined };
  }
  const { signedUrl } = await storageService.uploadWithSignedUrl({
    ...testFile,
    expiresInSeconds: 3600, // 1 hour
  });
  return { testFileName: testFile.fileName, signedUrl };
}

// A missing delete permission or a slow delete must not fail validation.
async function deleteTestFileBestEffort(
  storageService: StorageService,
  testFileName: string,
) {
  try {
    await storageService.deleteFiles([testFileName]);
  } catch (deleteError) {
    logger.warn(
      `Failed to delete blob storage validation test file ${testFileName}`,
      deleteError,
    );
  }
}

async function checkAndUpload(params: TestUploadParams) {
  const { credentials, gcsServiceAccountKey } = resolveCredentials(params);
  // S3 without keys signs as the deployment's own AWS identity, so it only
  // talks to AWS itself and never hands the caller a URL signed with it.
  const usesHostCredentials = !isGcsConfig(params.config) && !credentials;
  const config = usesHostCredentials
    ? { ...params.config, endpoint: null }
    : params.config;
  await assertSafeEndpoint(config);
  const storageService = createTestStorageService(
    config,
    credentials,
    gcsServiceAccountKey,
  );
  // Keyless GCS skips the signed URL: V4 signing needs a private key, which
  // ADC identities (e.g. GKE metadata) don't have, and the export itself never
  // signs. A GCS key can sign. IAM role sessions cannot read objects, so a
  // signed URL would not open.
  const isKeylessGcs = isGcsConfig(config) && !gcsServiceAccountKey;
  const signs = !isKeylessGcs && !usesRoleAuth(config) && !usesHostCredentials;
  const uploaded = await uploadTestFile(storageService, {
    projectId: params.projectId,
    config,
    signs,
  });
  return { storageService, ...uploaded };
}

async function withTimeout<T>(promise: Promise<T>, timeoutMs: number) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_, reject) => {
        timer = setTimeout(
          () => reject(new BlobStorageTestUploadTimeoutError(timeoutMs)),
          timeoutMs,
        );
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

// StorageService wraps provider and credential-provider errors in
// `new Error(msg, { cause })`, so the type checks walk the cause chain.
function hasCauseOfType(
  error: unknown,
  type: abstract new (...args: never[]) => Error,
): boolean {
  let current: unknown = error;
  for (let depth = 0; depth < 10 && current instanceof Error; depth++) {
    const { cause } = current;
    if (current instanceof type) return true;
    current = cause;
  }
  return false;
}

function classifyTestUploadError(
  error: unknown,
): BlobStorageTestUploadResult & { outcome: "customer_fault" | "transient" } {
  // STS on Langfuse's side failed, not the customer's role.
  if (hasCauseOfType(error, CrossAccountRoleError)) {
    return { outcome: "transient", error };
  }
  const reason = classifyCustomerFault(error);
  if (reason) return { outcome: "customer_fault", reason, error };
  if (hasCauseOfType(error, InvalidRequestError)) {
    return { outcome: "customer_fault", reason: "invalid_config", error };
  }
  return { outcome: "transient", error };
}

/**
 * Uploads a test file with the given config, after the endpoint and
 * bucket-host SSRF checks, then deletes it in the background. Never throws:
 * failures come back classified as customer fault or transient. The timeout
 * covers the checks and the upload, not the delete.
 */
export async function runBlobStorageTestUpload(
  params: TestUploadParams & { timeoutMs?: number },
): Promise<BlobStorageTestUploadResult> {
  const upload = checkAndUpload({
    ...params,
    config: normalizeConfig(params.config),
  });
  // Cleanup follows the upload whenever it lands, even after a timeout.
  upload.then(
    ({ storageService, testFileName }) =>
      deleteTestFileBestEffort(storageService, testFileName),
    () => {},
  );
  try {
    const { testFileName, signedUrl } = await withTimeout(
      upload,
      params.timeoutMs ?? TEST_UPLOAD_TIMEOUT_MS,
    );
    return { outcome: "success", testFileName, signedUrl };
  } catch (error) {
    return classifyTestUploadError(error);
  }
}
