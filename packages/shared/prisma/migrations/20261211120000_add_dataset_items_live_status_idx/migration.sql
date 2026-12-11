-- Covers only current, non-deleted item versions. The key order matches the
-- latest-version list (ORDER BY valid_from DESC, id), and the included status
-- column lets item counts filtered by status run as index-only scans instead of
-- visiting one table page per item.
-- Partial index: defined here only, since Prisma cannot express it in the schema.
CREATE INDEX CONCURRENTLY "dataset_items_project_id_dataset_id_live_status_idx" ON "dataset_items"("project_id", "dataset_id", "valid_from" DESC, "id") INCLUDE ("status") WHERE "valid_to" IS NULL AND "is_deleted" = false;
