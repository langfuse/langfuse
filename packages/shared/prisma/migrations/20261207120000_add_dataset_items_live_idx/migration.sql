-- Covers only current, non-deleted item versions, so reads of the latest
-- dataset state scale with live items instead of the full version history.
-- Partial index: defined here only, since Prisma cannot express it in the schema.
CREATE INDEX CONCURRENTLY "dataset_items_project_id_dataset_id_live_idx" ON "dataset_items"("project_id", "dataset_id", "valid_from" DESC, "id") WHERE "valid_to" IS NULL AND "is_deleted" = false;
