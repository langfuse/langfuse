/* eslint-disable @repo/no-length-as-boolean */
import { type z } from "zod";
import {
  OBSERVATION_FIELD_GROUPS_FULL,
  TRACE_EXPORT_FIELD_GROUPS,
  hasTraceFieldGroups,
  type BlobStorageIntegration,
  type ExportFieldGroup,
  type ExportSourceContext,
  GCS_USE_DEFAULT_CREDENTIALS,
} from "@langfuse/shared";
import type { blobStorageIntegrationFormSchema } from "@/src/features/blobstorage-integration/types";
import { getExportSourceFormValue } from "@/src/features/analytics-integrations/exportSource";

// Pre-parse (input) shape of the form; zod defaults make some fields optional.
export type BlobStorageFormValues = z.input<
  typeof blobStorageIntegrationFormSchema
>;

export type BlobStorageFieldChange = <K extends keyof BlobStorageFormValues>(
  name: K,
  value: BlobStorageFormValues[K],
) => void;

export type BlobStorageFieldErrors = Partial<
  Record<keyof BlobStorageFormValues, string>
>;

// The destination and schedule fields, without the export source and field
// groups.
export type BlobStorageSharedFormValues = Omit<
  BlobStorageFormValues,
  "exportSource" | "exportFieldGroups"
>;

export type BlobStorageSharedFieldChange = <
  K extends keyof BlobStorageSharedFormValues,
>(
  name: K,
  value: BlobStorageSharedFormValues[K],
) => void;

export type BlobStorageSharedFieldErrors = Partial<
  Record<keyof BlobStorageSharedFormValues, string>
>;

export function fieldControlProps<K extends string>(
  name: K,
  errors: Partial<Record<K, string>>,
) {
  const invalid = errors[name] !== undefined;
  return {
    id: `blob-storage-${name}`,
    error: invalid,
    "aria-invalid": invalid ? true : undefined,
  };
}

// Without a stored trace group the traces export is full, so show every trace
// group as selected; saving then stores the same full selection explicitly.
// trace_core is locked in the form and always kept in the selection.
function withTraceFieldGroups(groups: ExportFieldGroup[]): ExportFieldGroup[] {
  if (!hasTraceFieldGroups(groups)) {
    return [...groups, ...TRACE_EXPORT_FIELD_GROUPS];
  }
  return groups.includes("trace_core") ? groups : [...groups, "trace_core"];
}

// A full trace selection exports the same as no trace group, so it is stored
// without trace groups; the stored list then only names trace groups when the
// user deselected one.
export function toStoredFieldGroups(
  groups: ExportFieldGroup[],
): ExportFieldGroup[] {
  const isFullTraceSelection = TRACE_EXPORT_FIELD_GROUPS.every((group) =>
    groups.includes(group),
  );
  return isFullTraceSelection
    ? groups.filter(
        (group) =>
          !(TRACE_EXPORT_FIELD_GROUPS as readonly string[]).includes(group),
      )
    : groups;
}

type StoredBlobStorageIntegration =
  | (Partial<BlobStorageIntegration> & { hasSecretAccessKey?: boolean })
  | undefined;

function buildBlobStorageSharedFormValues(
  state: StoredBlobStorageIntegration,
): BlobStorageSharedFormValues {
  // A saved GCS integration with no stored key uses default credentials;
  // preselect that so re-saving does not demand a key.
  const isKeylessGcs =
    state?.type === "GOOGLE_CLOUD_STORAGE" &&
    state.hasSecretAccessKey === false;
  return {
    type: state?.type || "S3",
    bucketName: state?.bucketName || "",
    endpoint: state?.endpoint || null,
    region: state?.region || "auto",
    authType: state?.authType ?? "ACCESS_KEYS",
    accessKeyId: state?.accessKeyId || "",
    roleArn: state?.roleArn || "",
    secretAccessKey: isKeylessGcs
      ? GCS_USE_DEFAULT_CREDENTIALS
      : state?.secretAccessKey || null,
    prefix: state?.prefix || "",
    exportFrequency: (state?.exportFrequency ||
      "daily") as BlobStorageFormValues["exportFrequency"],
    enabled: state?.enabled ?? true,
    forcePathStyle: state?.forcePathStyle || false,
    fileType: state?.fileType || "PARQUET",
    exportMode: state?.exportMode || "FULL_HISTORY",
    exportStartDate: state?.exportStartDate || null,
    compressed: state?.compressed ?? true,
  };
}

export function buildBlobStorageFormValues(
  state: StoredBlobStorageIntegration,
  exportSourceCtx: ExportSourceContext,
): BlobStorageFormValues {
  return {
    ...buildBlobStorageSharedFormValues(state),
    exportSource: getExportSourceFormValue(
      state?.exportSource,
      exportSourceCtx,
    ),
    // Empty array in the DB means "export everything" (the worker falls back
    // to all groups), so surface it as the full selection in the form.
    exportFieldGroups: withTraceFieldGroups(
      state?.exportFieldGroups?.length
        ? (state.exportFieldGroups as ExportFieldGroup[])
        : [...OBSERVATION_FIELD_GROUPS_FULL],
    ),
  };
}
