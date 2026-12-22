-- Organization rows store the audit log field groups they export, so only the
-- export source stays tied to the scope.
ALTER TABLE "blob_storage_integrations" DROP CONSTRAINT IF EXISTS "blob_storage_integrations_scope_export_check";
ALTER TABLE "blob_storage_integrations" ADD CONSTRAINT "blob_storage_integrations_scope_export_check" CHECK (
  ("scope" = 'PROJECT' AND "export_source" IS NOT NULL)
  OR ("scope" = 'ORGANIZATION' AND "export_source" IS NULL)
);
