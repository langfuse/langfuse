-- inserted_at is not in the sorting key, so filtering on an inserted_at range
-- otherwise reads every granule of the organization. Existing parts are
-- materialized; that only reads inserted_at.
ALTER TABLE audit_logs {CLICKHOUSE_CLUSTER_CLAUSE} ADD INDEX IF NOT EXISTS idx_inserted_at inserted_at TYPE minmax GRANULARITY 1 SETTINGS alter_sync = 2;
ALTER TABLE audit_logs {CLICKHOUSE_CLUSTER_CLAUSE} MATERIALIZE INDEX IF EXISTS idx_inserted_at SETTINGS mutations_sync = 2;
