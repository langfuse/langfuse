---
name: clickhouse-best-practices
description: Use when writing or reviewing Langfuse ClickHouse migrations, schema, or queries. Covers canonical migration templates, view and MV changes, mutations, dedup idioms, and query attribution.
---

# ClickHouse in Langfuse

Generic ClickHouse guidance: <https://clickhouse.com/docs/best-practices>.
Placeholders and rendering: `packages/shared/clickhouse/migrations/README.md`.
Query-AST read idioms: `packages/shared/src/server/query-ast/README.md`.

## Langfuse-specific rules

### Migrations

- Author only in `packages/shared/clickhouse/migrations/canonical/`. After any
  change run `pnpm --filter @langfuse/shared run test prepareMigrations.test.ts`;
  it checks both rendered modes, placeholders, `alter_sync = 2` on metadata
  ALTERs (from 0062), and atomic replaces.
- Fix forward with a new migration; do not tidy shipped ones. Only 0001–0047 are
  byte-pinned by the test, so later files are unprotected. Change shipped SQL
  only for a verified fix, after checking the rendered diff in both modes.
- Use `mutations_sync = 2` only when a later step needs the mutation finished;
  keep intentionally deferred index builds (`MATERIALIZE INDEX`) asynchronous.
- Redefine a plain view with `DROP VIEW IF EXISTS <name> {CLICKHOUSE_CLUSTER_CLAUSE};`
  then `CREATE VIEW <name> {CLICKHOUSE_CLUSTER_CLAUSE} AS …` in the same file;
  atomic replace needs `renameat2`, which NFS/EFS volumes lack. golang-migrate
  splits files on `;` without parsing SQL, so keep semicolons out of comments and
  string literals. Keep every statement idempotent (`IF EXISTS` / `IF NOT EXISTS`)
  so a dirty migration can rerun after `migrate force`. Readers fail during the
  drop/create window, so keep plain views off product hot paths.
- Change a materialized view's SELECT with
  `ALTER TABLE <mv> {CLICKHOUSE_CLUSTER_CLAUSE} MODIFY QUERY <select>`; never
  drop and recreate a live MV (rows inserted in between are lost). If the new
  SELECT reads or writes new columns, land the source and destination ALTERs
  first: a stale destination accepts inserts and silently drops the new fields.
- New tenant tables lead `ORDER BY` with `project_id`; every read is
  single-project.

### Queries

- In query-AST code, do not filter `project_id` by hand; compilation injects it
  into every tenanted relation.
- Dedup is declared per table in the query-AST registry: traces, observations,
  and scores use `limitBy` (latest version via `LIMIT 1 BY`); FINAL is opt-in
  (`useFinal(["scores"])`); `events_core` and `events_full` are immutable at read
  time and take neither.
- `is_deleted` on `traces`, `observations`, `scores`, and `dataset_run_items_rmt`
  is dormant: deletes use lightweight `DELETE`, which reads already hide, and
  nothing writes `is_deleted = 1`. Do not add `is_deleted = 0` filters unless
  soft-delete writes are introduced. Exception: `blob_storage_file_log` really
  soft-deletes (`ingestionFileDeletion.ts` writes it,
  `batch-project-blob-cleaner` reads it).
- Avoid mutations. Update ReplacingMergeTree rows by inserting a newer version.
  Delete with `DELETE FROM` through the repository helpers, which apply
  `CLICKHOUSE_LIGHTWEIGHT_DELETE_MODE` and its per-table exclusions. The events
  tables' one update path (`events.ts`) honors `CLICKHOUSE_USE_LIGHTWEIGHT_UPDATE`.

### Query attribution

- Set attribution at entry points with `contextWithLangfuseProps`
  (`packages/shared/src/server/headerPropagation.ts`), not per repository call.
  It lands in `system.query_log.log_comment` as JSON; read it with
  `JSONExtractString(log_comment, 'surface')` (also `'route'`, `'projectId'`).
  Surfaces are `clickHouseQuerySurfaces` in
  `packages/shared/src/server/clickhouse/queryTags.ts`; ClickhouseWriter batch
  inserts log `projectId = "MULTI_PROJECT"`.
