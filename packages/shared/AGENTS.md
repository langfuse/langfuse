# Agent Guidelines for `@langfuse/shared`

- Keep `package.json#exports` and barrel files aligned when changing export surfaces. `src/server/ee/*` is Enterprise-licensed (for EE logic shared between `web` and `worker`); keep OSS paths out of it.
- Keep BullMQ queue payloads (`src/server/queues.ts`) backward-compatible during rolling deployments. When changing a cron pattern in `scheduleRecurringJob`, append the old pattern to `previousPatterns`.
- Model visibility: project-scoped `models` reads must filter via `visibleModelsWhere` (Prisma) or `visibleModelsSql` (raw SQL) and rank via `modelScopeRankSql`; call `clearModelCacheForOrganization` after org definition changes.
- Media URLs: sign Langfuse-managed media through `getMediaDownloadUrl` (`src/server/media/getMediaDownloadUrl.ts`), never `getSignedUrl` directly, so unsafe Content-Types force download and OCI falls back to `null`.
- Eval/Topics caches: invalidate via `invalidateProjectEvalConfigCaches` after committed rule, config, facet, or assignment changes.
- Plans/entitlements: server resolvers read shared `env`; tests must override `@langfuse/shared/src/env`, not `process.env` or web `env.mjs`.
- ClickHouse auth (`src/server/clickhouse/auth.ts`): `clickhouseClient()` returns a fresh client on JWT rotation; do not hold a client beyond one unit of work.
- Transcripts & events-dispatch (`src/server/eventsDispatch/versions/v1.ts`): V1 envelope freezes schema without importing live schemas; breaking changes require a new version module. Readers treat `UnsupportedTraceTranscriptVersionError` as retryable.
- Dashboard widgets (`src/features/dashboards/`): saved definitions share whole-widget `schemaVersion: 1`; author saves go through `validatedWidgetProjection` in `widget-definition-storage.ts`.
- Query AST (`src/server/query-ast/`): compile ClickHouse queries via `compileClickhouseQuery` and run via `queryClickhouseAst` in `src/server/repositories/*`; never use `FINAL` on `events`; keep `*.golden.test.ts` baselines next to call sites. Read `src/features/query/AGENTS.md` before changing dashboard views.
- ClickHouse migrations (`clickhouse/migrations/canonical/*`): use `{CLICKHOUSE_CLUSTER_CLAUSE}`, `{CLICKHOUSE_REPLICATION_PREFIX}` (replicated engines only), literal `SETTINGS alter_sync = 2` on column/index ALTERs, and `ALTER TABLE ... MODIFY QUERY` for MVs; verify with `pnpm --filter @langfuse/shared run test prepareMigrations`.
- If a schema or domain constant change affects blob storage exports (`LISTABLE_SCORE_TYPES` or export queries), verify parity with the published blob storage export docs.
