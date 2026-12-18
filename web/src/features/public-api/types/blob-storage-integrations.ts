import { z } from "zod";
import {
  AnalyticsIntegrationExportSource,
  OBSERVATION_FIELD_GROUPS_FULL,
  SCORE_EXPORT_FIELD_GROUPS,
  BLOB_STORAGE_REGION_INVALID_MESSAGE,
  BLOB_STORAGE_REGION_REGEX,
  STORAGE_ROLE_ARN_INVALID_MESSAGE,
  STORAGE_ROLE_ARN_REGEX,
} from "@langfuse/shared";
import {
  validateAzureContainerName,
  validateExportFieldGroups,
  exportStartDateNotInFuture,
  EXPORT_START_DATE_FUTURE_ERROR,
} from "@/src/features/blobstorage-integration/validation";
/**
 * Enums
 */

const BlobStorageIntegrationType = z.enum([
  "S3",
  "S3_COMPATIBLE",
  "AZURE_BLOB_STORAGE",
  "GOOGLE_CLOUD_STORAGE",
]);

const BlobStorageIntegrationAuthType = z.enum(["ACCESS_KEYS", "ROLE_ARN"]);

const BlobStorageIntegrationFileType = z.enum([
  "JSON",
  "CSV",
  "JSONL",
  "PARQUET",
]);

// Kept as a separate export for the response type. Now identical to the request
// enum since Parquet is generally available and settable via the API.
const BlobStorageIntegrationFileTypeResponse = z.enum([
  "JSON",
  "CSV",
  "JSONL",
  "PARQUET",
]);

const BlobStorageExportMode = z.enum([
  "FULL_HISTORY",
  "FROM_TODAY",
  "FROM_CUSTOM_DATE",
]);

/**
 * Public REST enum for the blob-storage export source. Intentionally distinct
 * from the internal `AnalyticsIntegrationExportSource` (Prisma): names here
 * mirror the labels users see in the UI rather than the legacy internal
 * identifiers. Maps to the internal enum via `toInternalExportSource` /
 * `toPublicExportSource`.
 */
export const BlobStorageExportSource = z.enum([
  "LEGACY_TRACES_OBSERVATIONS",
  "OBSERVATIONS_V2",
  "LEGACY_TRACES_AND_ENRICHED_OBSERVATIONS",
]);

const PUBLIC_TO_INTERNAL_EXPORT_SOURCE = {
  LEGACY_TRACES_OBSERVATIONS:
    AnalyticsIntegrationExportSource.TRACES_OBSERVATIONS,
  OBSERVATIONS_V2: AnalyticsIntegrationExportSource.EVENTS,
  LEGACY_TRACES_AND_ENRICHED_OBSERVATIONS:
    AnalyticsIntegrationExportSource.TRACES_OBSERVATIONS_EVENTS,
} as const satisfies Record<
  z.infer<typeof BlobStorageExportSource>,
  AnalyticsIntegrationExportSource
>;

const INTERNAL_TO_PUBLIC_EXPORT_SOURCE = {
  [AnalyticsIntegrationExportSource.TRACES_OBSERVATIONS]:
    "LEGACY_TRACES_OBSERVATIONS",
  [AnalyticsIntegrationExportSource.EVENTS]: "OBSERVATIONS_V2",
  [AnalyticsIntegrationExportSource.TRACES_OBSERVATIONS_EVENTS]:
    "LEGACY_TRACES_AND_ENRICHED_OBSERVATIONS",
} as const satisfies Record<
  AnalyticsIntegrationExportSource,
  z.infer<typeof BlobStorageExportSource>
>;

export const toInternalExportSource = (
  publicValue: z.infer<typeof BlobStorageExportSource>,
): AnalyticsIntegrationExportSource =>
  PUBLIC_TO_INTERNAL_EXPORT_SOURCE[publicValue];

export const toPublicExportSource = (
  internalValue: AnalyticsIntegrationExportSource,
): z.infer<typeof BlobStorageExportSource> =>
  INTERNAL_TO_PUBLIC_EXPORT_SOURCE[internalValue];

// Trace groups are configurable in the UI only and never cross the public API,
// so SDKs never receive a value outside this enum.
const PUBLIC_EXPORT_FIELD_GROUPS = [
  ...OBSERVATION_FIELD_GROUPS_FULL,
  ...SCORE_EXPORT_FIELD_GROUPS,
] as const;

const BlobStorageExportFieldGroup = z.enum(PUBLIC_EXPORT_FIELD_GROUPS);

type PublicExportFieldGroup = z.infer<typeof BlobStorageExportFieldGroup>;

export const toPublicExportFieldGroups = (
  groups: readonly string[],
): PublicExportFieldGroup[] =>
  groups.filter((group): group is PublicExportFieldGroup =>
    (PUBLIC_EXPORT_FIELD_GROUPS as readonly string[]).includes(group),
  );

/**
 * Request/Response Types
 */

// The destination and schedule fields every export shares.
export const BlobStorageExportRequestBase = z.object({
  type: BlobStorageIntegrationType,
  bucketName: z.string().min(1),
  endpoint: z.string().nullable().optional(),
  region: z.string().trim().min(1).regex(BLOB_STORAGE_REGION_REGEX, {
    message: BLOB_STORAGE_REGION_INVALID_MESSAGE,
  }),
  authType: BlobStorageIntegrationAuthType.optional(),
  accessKeyId: z.string().nullable().optional(),
  secretAccessKey: z.string().nullable().optional(),
  roleArn: z
    .string()
    .trim()
    .regex(STORAGE_ROLE_ARN_REGEX, {
      message: STORAGE_ROLE_ARN_INVALID_MESSAGE,
    })
    .nullable()
    .optional(),
  prefix: z
    .string()
    .optional()
    .default("")
    .refine(
      (value) => value === "" || value.endsWith("/"),
      "Prefix must be empty or end with a forward slash",
    ),
  exportFrequency: z.enum(["every_20_minutes", "hourly", "daily", "weekly"]),
  enabled: z.boolean(),
  forcePathStyle: z.boolean(),
  fileType: BlobStorageIntegrationFileType,
  exportMode: BlobStorageExportMode,
  exportStartDate: z.coerce
    .date()
    .refine(exportStartDateNotInFuture, {
      message: EXPORT_START_DATE_FUTURE_ERROR,
    })
    .nullable()
    .optional(),
  compressed: z.boolean().optional().default(true),
});

export type BlobStorageExportRequestBaseType = z.infer<
  typeof BlobStorageExportRequestBase
>;

// The checks across fields of BlobStorageExportRequestBase.
export const refineBlobStorageExportRequest = (
  data: BlobStorageExportRequestBaseType,
  ctx: z.RefinementCtx,
) => {
  if (data.exportMode === "FROM_CUSTOM_DATE" && !data.exportStartDate) {
    ctx.addIssue({
      code: "custom",
      message:
        "exportStartDate is required when exportMode is FROM_CUSTOM_DATE",
      path: ["exportStartDate"],
    });
  }
  validateAzureContainerName(data, ctx);
  if (data.authType !== "ROLE_ARN") return;
  if (data.type !== "S3") {
    ctx.addIssue({
      code: "custom",
      message: "authType ROLE_ARN is only available for type S3",
      path: ["authType"],
    });
  }
  if (data.accessKeyId || data.secretAccessKey) {
    ctx.addIssue({
      code: "custom",
      message:
        "accessKeyId and secretAccessKey must not be set when authType is ROLE_ARN",
      path: ["authType"],
    });
  }
};

export const CreateBlobStorageIntegrationRequest =
  BlobStorageExportRequestBase.extend({
    projectId: z.string(),
    exportSource: BlobStorageExportSource.nullable().optional(),
    exportFieldGroups: z
      .array(BlobStorageExportFieldGroup)
      .nullable()
      .optional(),
  })
    .strict()
    .superRefine(refineBlobStorageExportRequest)
    .superRefine((data, ctx) => {
      if (data.exportSource == null && data.exportFieldGroups != null) {
        ctx.addIssue({
          code: "custom",
          message:
            "exportSource is required when exportFieldGroups is provided",
          path: ["exportSource"],
        });
        return;
      }
      if (data.exportFieldGroups != null && data.exportSource != null) {
        validateExportFieldGroups(
          { exportFieldGroups: data.exportFieldGroups },
          ctx,
        );
      }
    });

// The response fields every export shares. Never includes the secret access
// key.
export const BlobStorageExportResponseBase = z.object({
  type: BlobStorageIntegrationType,
  bucketName: z.string(),
  endpoint: z.string().nullable(),
  region: z.string(),
  authType: BlobStorageIntegrationAuthType,
  accessKeyId: z.string().nullable(),
  roleArn: z.string().nullable(),
  externalId: z.string().nullable(),
  crossAccountRoleArn: z.string().nullable(),
  prefix: z.string(),
  exportFrequency: z.string(),
  enabled: z.boolean(),
  forcePathStyle: z.boolean(),
  fileType: BlobStorageIntegrationFileTypeResponse,
  exportMode: BlobStorageExportMode,
  exportStartDate: z.coerce.date().nullable(),
  compressed: z.boolean(),
  nextSyncAt: z.coerce.date().nullable(),
  lastSyncAt: z.coerce.date().nullable(),
  lastError: z.string().nullable(),
  lastErrorAt: z.coerce.date().nullable(),
  createdAt: z.coerce.date(),
  updatedAt: z.coerce.date(),
});

export type BlobStorageExportResponseBaseType = z.infer<
  typeof BlobStorageExportResponseBase
>;

const BlobStorageIntegrationResponse = BlobStorageExportResponseBase.extend({
  id: z.string(),
  projectId: z.string(),
  exportSource: BlobStorageExportSource,
  exportFieldGroups: z.array(BlobStorageExportFieldGroup).nullable(),
}).strict();

export type BlobStorageIntegrationResponseType = z.infer<
  typeof BlobStorageIntegrationResponse
>;

export const BlobStorageSyncStatus = z.enum([
  "idle",
  "running",
  "queued",
  "up_to_date",
  "disabled",
  "error",
]);

const BlobStorageIntegrationStatusResponse = z
  .object({
    id: z.string(),
    projectId: z.string(),
    syncStatus: BlobStorageSyncStatus,
    enabled: z.boolean(),
    lastSyncAt: z.coerce.date().nullable(),
    nextSyncAt: z.coerce.date().nullable(),
    lastError: z.string().nullable(),
    lastErrorAt: z.coerce.date().nullable(),
  })
  .strict();

export type BlobStorageIntegrationStatusResponseType = z.infer<
  typeof BlobStorageIntegrationStatusResponse
>;
