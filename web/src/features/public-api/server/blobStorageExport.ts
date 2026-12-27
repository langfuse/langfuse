import { type BlobStorageIntegration } from "@langfuse/shared/src/db";
import {
  BlobStorageIntegrationType,
  StorageIntegrationAuthType,
} from "@langfuse/shared";
import { decrypt } from "@langfuse/shared/encryption";
import {
  type BlobStorageExportRequestBaseType,
  type BlobStorageExportResponseBaseType,
} from "@/src/features/public-api/types/blob-storage-integrations";

/**
 * The response fields every blob storage export shares. Never includes
 * secretAccessKey. The external ID is not a secret: the customer needs it for
 * the role's trust policy.
 */
export function toBlobStorageExportResponseBase(
  integration: BlobStorageIntegration,
  crossAccountRoleArn: string | null,
): BlobStorageExportResponseBaseType {
  return {
    type: integration.type,
    bucketName: integration.bucketName,
    endpoint: integration.endpoint,
    region: integration.region,
    authType: integration.authType,
    accessKeyId: integration.accessKeyId,
    roleArn: integration.roleArn,
    externalId: integration.externalId ? decrypt(integration.externalId) : null,
    crossAccountRoleArn,
    prefix: integration.prefix,
    exportFrequency: integration.exportFrequency,
    enabled: integration.enabled,
    forcePathStyle: integration.forcePathStyle,
    fileType: integration.fileType,
    exportMode: integration.exportMode,
    exportStartDate: integration.exportStartDate,
    compressed: integration.compressed,
    nextSyncAt: integration.nextSyncAt,
    lastSyncAt: integration.lastSyncAt,
    lastError: integration.lastError,
    lastErrorAt: integration.lastErrorAt,
    createdAt: integration.createdAt,
    updatedAt: integration.updatedAt,
  };
}

/**
 * The auth type and role ARN a public API save stores. An omitted authType
 * means IAM role auth for S3 when the request sends a role ARN or the
 * integration already uses one, unless it sends access keys. A GET-then-PUT
 * round trip therefore keeps the stored auth type.
 */
function resolvePublicApiStorageAuth(
  request: {
    type: BlobStorageIntegrationType;
    authType?: StorageIntegrationAuthType;
    roleArn?: string | null;
    accessKeyId?: string | null;
    secretAccessKey?: string | null;
  },
  existing: {
    authType: StorageIntegrationAuthType;
    roleArn: string | null;
  } | null,
) {
  const sendsAccessKeys = Boolean(
    request.accessKeyId || request.secretAccessKey,
  );
  const defaultsToRoleAuth =
    request.type === BlobStorageIntegrationType.S3 &&
    !sendsAccessKeys &&
    (Boolean(request.roleArn) ||
      existing?.authType === StorageIntegrationAuthType.ROLE_ARN);
  const authType =
    request.authType ??
    (defaultsToRoleAuth
      ? StorageIntegrationAuthType.ROLE_ARN
      : StorageIntegrationAuthType.ACCESS_KEYS);
  const roleArn =
    authType === StorageIntegrationAuthType.ROLE_ARN
      ? (request.roleArn ?? existing?.roleArn ?? null)
      : null;
  return { authType, roleArn };
}

/** The destination and schedule fields a public API save stores. */
export function toPublicApiStorageData(
  request: BlobStorageExportRequestBaseType,
  existing: {
    authType: StorageIntegrationAuthType;
    roleArn: string | null;
  } | null,
) {
  return {
    ...resolvePublicApiStorageAuth(request, existing),
    type: request.type,
    bucketName: request.bucketName,
    endpoint: request.endpoint || null,
    region: request.region,
    accessKeyId: request.accessKeyId || null,
    secretAccessKey: request.secretAccessKey ?? null,
    prefix: request.prefix,
    exportFrequency: request.exportFrequency,
    enabled: request.enabled,
    forcePathStyle: request.forcePathStyle,
    fileType: request.fileType,
    exportMode: request.exportMode,
    exportStartDate: request.exportStartDate ?? null,
    compressed: request.compressed,
  };
}
