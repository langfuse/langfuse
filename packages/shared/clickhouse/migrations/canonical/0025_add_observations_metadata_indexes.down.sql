ALTER TABLE observations {CLICKHOUSE_CLUSTER_CLAUSE} DROP INDEX IF EXISTS idx_res_metadata_value SETTINGS alter_sync = 2;
ALTER TABLE observations {CLICKHOUSE_CLUSTER_CLAUSE} DROP INDEX IF EXISTS idx_res_metadata_key SETTINGS alter_sync = 2;
