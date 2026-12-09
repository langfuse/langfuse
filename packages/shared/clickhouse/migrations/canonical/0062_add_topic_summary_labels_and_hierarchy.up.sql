-- Category label of each summary, for categorical facets.
ALTER TABLE topic_facet_summaries {CLICKHOUSE_CLUSTER_CLAUSE} ADD COLUMN IF NOT EXISTS labels Array(String) DEFAULT []{CLICKHOUSE_CLUSTERED_ONLY: SETTINGS alter_sync = 2};

-- Topic tree: a topic's parent by stable ID ('' at the top level) and whether it is a leaf (assigned traces) or a parent (groups other topics).
ALTER TABLE topics {CLICKHOUSE_CLUSTER_CLAUSE} ADD COLUMN IF NOT EXISTS parent_stable_id String DEFAULT '', ADD COLUMN IF NOT EXISTS kind LowCardinality(String) DEFAULT 'leaf'{CLICKHOUSE_CLUSTERED_ONLY: SETTINGS alter_sync = 2};
