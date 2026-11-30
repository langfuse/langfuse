ALTER TABLE scores {CLICKHOUSE_CLUSTER_CLAUSE} ADD COLUMN IF NOT EXISTS execution_trace_id Nullable(String) SETTINGS alter_sync = 2;
