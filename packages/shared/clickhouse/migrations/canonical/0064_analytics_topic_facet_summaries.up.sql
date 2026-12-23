-- The export cursor is processing time. Filtering on the source unit's partition
-- would miss summaries of older traces and sessions. Build the index on existing
-- parts in the background so the first incremental reads can skip history too.
ALTER TABLE topic_facet_summaries {CLICKHOUSE_CLUSTER_CLAUSE} ADD INDEX IF NOT EXISTS idx_created_at created_at TYPE minmax GRANULARITY 1 SETTINGS alter_sync = {CLICKHOUSE_REPLICA_SYNC};
ALTER TABLE topic_facet_summaries {CLICKHOUSE_CLUSTER_CLAUSE} MATERIALIZE INDEX IF EXISTS idx_created_at;

-- Count a facet version once per source within each hourly group. Reprocessing
-- in another group can count in both until the source parts merge.
CREATE VIEW IF NOT EXISTS analytics_topic_facet_summaries {CLICKHOUSE_CLUSTER_CLAUSE} AS
SELECT
    project_id,
    toStartOfHour(created_at) AS hour,
    unit_type,
    trigger_type,
    toString(s.processing_state) AS processing_state,
    uniqCombined(facet_id, facet_version, unit_hash) AS summary_count,
    -- Match billable_events_topic_facet_summaries_mv's state exclusions, not
    -- its insert-time freshness check or the billing ledger's 24-hour lookback.
    if(s.processing_state IN ('empty_input', 'input_too_large'), 0, summary_count) AS billable_summary_count
FROM topic_facet_summaries AS s
WHERE hour < toStartOfHour(now('UTC'))
GROUP BY project_id, hour, unit_type, trigger_type, s.processing_state;
