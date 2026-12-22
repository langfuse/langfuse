// Router helpers for blob storage exports: the saved form fields, the config
// response, and the logged and audited outcome of a manual run or a validation.

import { TRPCError } from "@trpc/server";
import { type z } from "zod";
import {
  type AuditRequestContext,
  type BlobStorageIntegrationFileType,
} from "@langfuse/shared";
import { decrypt } from "@langfuse/shared/encryption";
import { logger } from "@langfuse/shared/src/server";
import { CrossAccountRoleError } from "@langfuse/shared/src/server/ee/customerRoleAuth/customerRoleCredentials";
import {
  auditLog,
  type AuditLogActor,
} from "@/src/features/audit-logs/auditLog";
import { type blobStorageIntegrationFormSchemaBase } from "@/src/features/blobstorage-integration/types";

/** The destination and schedule fields of a settings form save. */
export const toFormStorageData = (
  form: Omit<
    z.infer<typeof blobStorageIntegrationFormSchemaBase>,
    "exportSource" | "exportFieldGroups" | "fileType"
  > & { fileType?: BlobStorageIntegrationFileType },
) => ({
  type: form.type,
  bucketName: form.bucketName,
  endpoint: form.endpoint || null,
  region: form.region,
  authType: form.authType,
  accessKeyId: form.accessKeyId ?? null,
  secretAccessKey: form.secretAccessKey ?? null,
  roleArn: form.roleArn ?? null,
  prefix: form.prefix ?? "",
  exportFrequency: form.exportFrequency,
  enabled: form.enabled,
  forcePathStyle: form.forcePathStyle,
  fileType: form.fileType,
  exportMode: form.exportMode,
  exportStartDate: form.exportStartDate ?? null,
  compressed: form.compressed,
});

/**
 * A stored integration without its secrets: only whether a secret is stored,
 * so the form can tell a keyless GCS integration from one with a key. The
 * external ID itself is only returned on demand.
 */
export const toBlobStorageConfigResponse = <
  T extends { secretAccessKey: string | null; externalId: string | null },
>({
  secretAccessKey,
  externalId,
  ...rest
}: T) => ({
  ...rest,
  hasSecretAccessKey: Boolean(secretAccessKey),
  hasExternalId: Boolean(externalId),
});

/** The stored integration with its secret decrypted, as the export uses it. */
export const withDecryptedSecret = <
  T extends { secretAccessKey: string | null },
>(
  integration: T,
): T => ({
  ...integration,
  secretAccessKey: integration.secretAccessKey
    ? decrypt(integration.secretAccessKey)
    : null,
});

const getAuditLogErrorType = (error: unknown) => {
  if (error instanceof TRPCError) {
    return error.code;
  }
  if (error instanceof Error) {
    return error.name;
  }
  return "UnknownError";
};

const formatRootCause = (err: Error): string => {
  // SDK errors (e.g. S3, GCS) carry a descriptive name like
  // "SignatureDoesNotMatch" while .message is often generic ("Invalid argument.").
  const name = err.name && err.name !== "Error" ? err.name : "";
  if (name && err.message) return `${name}: ${err.message}`;
  return name || err.message;
};

const getErrorMessage = (error: unknown, fallback: string): string => {
  if (!(error instanceof Error)) return fallback;
  // Walk the full cause chain to find the deepest (most specific) error.
  // StorageService wraps SDK errors in multiple layers of handleStorageError.
  let deepest: Error = error;
  while (deepest.cause instanceof Error) {
    deepest = deepest.cause;
  }
  if (deepest !== error) {
    const rootCause = formatRootCause(deepest);
    if (rootCause) return `${error.message}: ${rootCause}`.slice(0, 500);
  }
  return error.message;
};

type BlobStorageActionAudit = {
  session: Extract<AuditLogActor, { session: unknown }>["session"];
  resourceId: string;
  request: AuditRequestContext;
  // Names the export in log lines and error messages, e.g. "audit log export".
  label: string;
};

/** Audits a manual run or validation; a failed audit write is only logged. */
export const auditBlobStorageAction = ({
  session,
  resourceId,
  request,
  label,
  action,
  after,
}: BlobStorageActionAudit & {
  action: "runNow" | "validate";
  after: Record<string, unknown>;
}) =>
  auditLog({
    session,
    action,
    resourceType: "blobStorageIntegration",
    resourceId,
    after,
    request,
  }).catch((auditLogError) => {
    logger.error(
      `Failed to create audit log for ${label} ${action === "runNow" ? "run" : "validation"}`,
      auditLogError,
    );
  });

/** Logs and audits a failed manual run, and returns the error to throw. */
export const recordRunNowFailure = async (
  error: unknown,
  audit: BlobStorageActionAudit,
): Promise<TRPCError> => {
  logger.error(`Failed to trigger ${audit.label} run`, error);
  await auditBlobStorageAction({
    ...audit,
    action: "runNow",
    after: { outcome: "failure", error: getAuditLogErrorType(error) },
  });
  return error instanceof TRPCError
    ? error
    : new TRPCError({
        code: "INTERNAL_SERVER_ERROR",
        message: `Failed to trigger ${audit.label} run`,
      });
};

/** Logs and audits a failed validation, and returns the error to throw. */
export const recordValidationFailure = async (
  error: unknown,
  audit: BlobStorageActionAudit & { subject: string },
): Promise<TRPCError> => {
  const errorMessage = getErrorMessage(
    error,
    "Unknown error occurred during validation",
  );
  logger.error(
    `Blob storage validation failed for ${audit.subject}: ${errorMessage}`,
    error,
  );
  await auditBlobStorageAction({
    ...audit,
    action: "validate",
    after: { outcome: "failure", error: getAuditLogErrorType(error) },
  });
  if (error instanceof TRPCError) {
    return error;
  }
  if (error instanceof CrossAccountRoleError) {
    return new TRPCError({
      code: "INTERNAL_SERVER_ERROR",
      message: "Langfuse could not reach the storage. Try again later.",
    });
  }
  return new TRPCError({
    code: "BAD_REQUEST",
    message: `Validation failed: ${errorMessage}`,
  });
};
