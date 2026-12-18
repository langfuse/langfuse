import { type z } from "zod";
import {
  AUDIT_LOG_EXPORT_FIELD_GROUPS,
  toAuditLogExportFieldGroups,
} from "@langfuse/shared";
import {
  buildBlobStorageSharedFormValues,
  type StoredBlobStorageIntegration,
} from "@/src/features/blobstorage-integration/components/formValues";
import { type auditLogExportFormSchema } from "@/src/ee/features/audit-log-export/types";

// Pre-parse (input) shape of the form; zod defaults make some fields optional.
export type AuditLogExportFormValues = z.input<typeof auditLogExportFormSchema>;

export type AuditLogExportFieldChange = <
  K extends keyof AuditLogExportFormValues,
>(
  name: K,
  value: AuditLogExportFormValues[K],
) => void;

export function buildAuditLogExportFormValues(
  state: StoredBlobStorageIntegration,
): AuditLogExportFormValues {
  return {
    ...buildBlobStorageSharedFormValues(state),
    // A saved export without groups exports core fields only; a new one
    // starts with every group selected.
    exportFieldGroups: state
      ? toAuditLogExportFieldGroups(state.exportFieldGroups ?? [])
      : [...AUDIT_LOG_EXPORT_FIELD_GROUPS],
  };
}
