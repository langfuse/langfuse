ALTER TABLE observations {CLICKHOUSE_CLUSTER_CLAUSE} ADD COLUMN usage_pricing_tier_id Nullable(String) SETTINGS alter_sync = 2;
ALTER TABLE observations {CLICKHOUSE_CLUSTER_CLAUSE} ADD COLUMN usage_pricing_tier_name Nullable(String) SETTINGS alter_sync = 2;
