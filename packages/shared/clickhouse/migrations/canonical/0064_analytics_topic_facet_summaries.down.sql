DROP VIEW IF EXISTS analytics_topic_facet_summaries {CLICKHOUSE_CLUSTER_CLAUSE};
ALTER TABLE topic_facet_summaries {CLICKHOUSE_CLUSTER_CLAUSE} DROP INDEX IF EXISTS idx_created_at SETTINGS alter_sync = 2;
