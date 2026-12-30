import { z } from "zod";
import { AUDIT_LOG_EXPORT_FIELD_GROUPS } from "@langfuse/shared";
import { blobStorageIntegrationFormSchemaBase } from "@/src/features/blobstorage-integration/types";
import {
  validateAzureContainerName,
  validateRoleAuth,
} from "@/src/features/blobstorage-integration/validation";

// The project export's destination and schedule fields. Audit logs have a
// single source, and their own field groups: core fields are always exported.
export const auditLogExportFormSchemaBase = blobStorageIntegrationFormSchemaBase
  .omit({ exportSource: true, exportFieldGroups: true })
  .extend({
    exportFieldGroups: z
      .array(z.enum(AUDIT_LOG_EXPORT_FIELD_GROUPS))
      .default([...AUDIT_LOG_EXPORT_FIELD_GROUPS]),
  });

export const auditLogExportFormSchema = auditLogExportFormSchemaBase
  .superRefine(validateAzureContainerName)
  .superRefine(validateRoleAuth);

export type AuditLogExportFormSchema = z.infer<typeof auditLogExportFormSchema>;
