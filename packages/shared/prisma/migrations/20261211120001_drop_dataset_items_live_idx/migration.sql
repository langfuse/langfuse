-- Redundant: dataset_items_project_id_dataset_id_live_status_idx has the same
-- key columns and predicate, so it serves every query this index served.
DROP INDEX CONCURRENTLY IF EXISTS "dataset_items_project_id_dataset_id_live_idx";
