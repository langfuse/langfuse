ALTER TABLE scores {CLICKHOUSE_CLUSTER_CLAUSE} DROP COLUMN IF EXISTS session_id SETTINGS mutations_sync = 2, alter_sync = 2;
