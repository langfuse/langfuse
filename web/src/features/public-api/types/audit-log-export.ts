import { z } from "zod";
import { AUDIT_LOG_EXPORT_FIELD_GROUPS } from "@langfuse/shared";
import {
  BlobStorageExportRequestBase,
  BlobStorageExportResponseBase,
  BlobStorageSyncStatus,
  refineBlobStorageExportRequest,
} from "@/src/features/public-api/types/blob-storage-integrations";

const AuditLogExportFieldGroup = z.enum(AUDIT_LOG_EXPORT_FIELD_GROUPS);

// The organization comes from the API key, so the body names no owner.
export const UpsertAuditLogExportRequest = BlobStorageExportRequestBase.extend({
  exportFieldGroups: z.array(AuditLogExportFieldGroup).nullable().optional(),
})
  .strict()
  .superRefine(refineBlobStorageExportRequest);

const AuditLogExportResponse = BlobStorageExportResponseBase.extend({
  id: z.string(),
  orgId: z.string(),
  exportFieldGroups: z.array(AuditLogExportFieldGroup),
  syncStatus: BlobStorageSyncStatus,
}).strict();

export type AuditLogExportResponseType = z.infer<typeof AuditLogExportResponse>;
