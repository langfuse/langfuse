-- The export cursor is processing time. Filtering on the source unit's partition
-- would miss summaries of older traces and sessions. Build the index on existing
-- parts in the background so the first incremental reads can skip history too.
ALTER TABLE topic_facet_summaries {CLICKHOUSE_CLUSTER_CLAUSE} ADD INDEX IF NOT EXISTS idx_created_at created_at TYPE minmax GRANULARITY 1 SETTINGS alter_sync = 2;
ALTER TABLE topic_facet_summaries {CLICKHOUSE_CLUSTER_CLAUSE} MATERIALIZE INDEX IF EXISTS idx_created_at;

-- FINAL selects the surviving version before the closed-hour and cursor filters.
-- Reprocessing can move a summary between hours, so these are snapshot counts.
CREATE VIEW IF NOT EXISTS analytics_topic_facet_summaries {CLICKHOUSE_CLUSTER_CLAUSE} AS
SELECT
    project_id,
    toStartOfHour(created_at) AS hour,
    unit_type,
    trigger_type,
    toString(s.processing_state) AS processing_state,
    count() AS summary_count,
    -- Match billable_events_topic_facet_summaries_mv's state exclusions, not
    -- its insert-time freshness check or the billing ledger's 24-hour lookback.
    countIf(s.processing_state NOT IN ('empty_input', 'input_too_large')) AS billable_summary_count
FROM topic_facet_summaries AS s FINAL
WHERE hour < toStartOfHour(now('UTC'))
GROUP BY project_id, hour, unit_type, trigger_type, s.processing_state;
