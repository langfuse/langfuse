# Langfuse review checklist

Repo-specific checks that `REVIEW.md`, lint, and tests do not cover.

## ClickHouse migrations

`packages/shared/src/server/clickhouse/prepareMigrations.test.ts` already
rejects literal `ON CLUSTER`, `CREATE OR REPLACE VIEW/TABLE`, `EXCHANGE TABLES`,
and missing `alter_sync = 2` on metadata ALTERs from migration 0062. Ask for it
to be run after a migration or renderer change, then check:

- `{CLICKHOUSE_REPLICATION_PREFIX}` only on engines that should be replicated
  in clustered mode and plain in unclustered mode; some tables are plain in
  both on purpose.
- ALTER ordering across files in both upgrade and rollback; `mutations_sync`
  when a later step depends on a mutation finishing.
- Rendered SQL for 0001–0047 is pinned. A fix that must change it needs the
  exact rendered differences verified in both modes before new checksums are
  accepted.
- Plain views are redefined with `DROP VIEW IF EXISTS` then `CREATE VIEW` in the
  same file, every statement idempotent so a dirty migration can rerun.
- Materialized views are never dropped and recreated while the source receives
  inserts (rows in between are lost); use `ALTER TABLE <mv> MODIFY QUERY` once
  column changes have reached all replicas.
- A new index has a `MATERIALIZE INDEX` in the same migration
  (`SETTINGS mutations_sync = 2` only on small tables, or it may time out).
- Full patterns: "Langfuse-Specific Rules" in
  [`clickhouse-best-practices`](../../clickhouse-best-practices/SKILL.md).

## Queries and data access

- Tenant isolation (`projectId` / `project_id` filters, procedure and route
  auth) is in the
  [security-review checklist](../../security-review/references/checklist.md).
- Never `FINAL` on `events`; the query AST rejects it, raw SQL builders do not.
- Raw SQL that references the Postgres `datasets` table, including joins and
  CTEs, uses an explicit column list, never `SELECT *` or `datasets.*`
  (`COUNT(*)` is fine). Secret-bearing dataset fields are read only through
  `web/src/features/datasets/server/remoteExperimentHelpers.ts`.
- Do not inline `code === "P2025"`; use `isPrismaRecordNotFoundError`
  (`packages/shared/src/server/prismaErrors.ts`) or, in worker,
  `isRecordNotFoundError` (`worker/src/features/integrations/prismaErrors.ts`),
  and map a hit to `LangfuseNotFoundError` (or a domain subclass) so it is a
  404, not a 500.
- Native Redis commands, not `redis.call` from Node (bad cluster routing):
  `redis.set(key, "1", "EX", ttl, "NX")`. `redis.call` inside Lua scripts is
  fine.
- `concat` instead of `push(...arr)` for potentially large arrays (stack
  overflow).

## Schema, contracts, and config

- A `schema.prisma` change usually comes with a migration in
  `packages/shared/prisma/migrations`.
- Data model changes for a new feature update the seeder.
- Fern mapping for `web/src/features/public-api/types`: zod `nullish` is
  `optional<nullable<T>>`, `nullable` is `nullable<T>`, `optional` is
  `optional<T>`.
- New vocabulary in shared backend code (schema field, signature option, enum
  member, env toggle, one-caller branch), or a conclusion that none is needed:
  review against
  [`new-concepts.md`](../../backend-dev-guidelines/references/new-concepts.md).
- Environment variables come from the package `env.mjs/ts`, not
  `process.env`.
- Frontend Langfuse Cloud checks use `useLangfuseCloudRegion`, never env vars.
