# Agent guidelines for `@langfuse/shared`

Update this file in the same PR when a contract it states changes; exported-surface changes usually need the `web` and `worker` guides too.

## Boundaries

- Keep `src/index.ts` and other client-safe entry points free of server modules, `src/db` and Prisma. `src/query-ast/` (the client-safe predicate half) has no server imports.
- When changing an export surface, update `package.json#exports` and the owning barrel in the same PR.
- `src/server/ee/` is under the Enterprise License (root `LICENSE`): EE logic that web and worker both import goes there; keep OSS code paths out of it.
- `src/server/ee/fips` and `src/server/ee/encryption/policy` load only env and the license check so they can run before anything connects; keep their imports that narrow.
- In-app-agent server subpaths hold storage, lifecycle and cross-process policy contracts; the Mastra runtime and sandbox belong to the worker.
- Helpers the query AST can use go in `src/server/clickhouse/`; `src/server/queries/clickhouse-sql/` holds only the legacy builders.
- Test cleanup imports ClickHouse from `@langfuse/shared/src/server/clickhouse` so built and source-aliased clients keep one module identity.
- New vocabulary here (a shared schema field, a signature option, an enum member, a branch for one caller) is owned by web, worker and ee at once: apply `.agents/skills/backend-dev-guidelines/references/new-concepts.md` first.

## Contracts

- Dashboards (`src/server/services/DashboardService/widget-definition-storage.ts`): breaking widget-definition changes advance the global `schemaVersion`, not a kind-specific one. Structural reads preserve invalid queries for repair; author saves and conversion validate through `validatedWidgetProjection`, not `projectedWidget`. New authoring creates saved widgets, not inline dashboard content.
- Sign Langfuse-managed media only through `getMediaDownloadUrl` (`src/server/media/getMediaDownloadUrl.ts`), never `getSignedUrl` directly.
- After eval rule or assignment changes, call `invalidateProjectEvalConfigCaches` (`src/server/evalJobConfigCache.ts`); it also clears the Topics and trace-evals gates.
- Every project-scoped read of `models` filters with `visibleModelsWhere` or `visibleModelsSql` (`src/server/ingestion/modelVisibility.ts`), never on null owner columns. After changing an organization's model definitions, call `clearModelCacheForOrganization`.
- Plan resolution reads shared's `env`: tests override `@langfuse/shared/src/env`, not `process.env` or a `@/src/env.mjs` mock.
- Persisted `LLMConnection` projections keep the credential row's `projectId`: Cloud Bedrock runtime auth checks it against `LANGFUSE_BEDROCK_LLM_CONNECTION_RUNTIME_CREDENTIALS_ALLOWED_PROJECT_IDS`. Langfuse AI callers pick their local AWS profile with `getLangfuseAIAwsProfile`; generic Bedrock auth uses only an explicit profile or the default credential chain.
- `billable_events` is an append-only billing ledger: keep it out of every delete, retention and cleaner path.
- `events_full.event_bytes`: keep the formula stable across small schema additions and add new large customer payload fields through a later migration; core and billing projections keep the untruncated estimate. Inserts may omit it; reads require it.
- A ClickHouse JWT change makes `clickhouseClient()` return a new client, so do not hold a client beyond one unit of work.
- `recordGauge` batches, and the next value replaces the cached one: windowed measurements call `flushMetricsToCloudWatch` after recording.
- `getShardIndex` (`src/server/redis/sharding.ts`): hash the unit identity when one project can dominate traffic.
- Events-dispatch streaming reads (`src/server/repositories/events-dispatch.ts`): keep exact tenant pairs and per-trace time windows when changing parameter chunking. Rows stay contiguous by project and trace ID so consumers can finish a trace at the next pair or a successful EOF; time buckets never precede trace ID.
- A new code evaluator error code (`src/server/evals/codeEvalDispatcherTypes.ts`) needs provider mappings, a user-visible message and worker classification in `worker/src/features/evaluation/evalExecutionMetrics.ts`.
- The LFE1 envelope is pinned by `src/server/ee/encryption/lfe1.vectors.json`, which other implementations must decrypt.

## Query AST and events predicates

- Read `src/server/query-ast/README.md` before writing AST code. Each migrated call site keeps a `*.golden.test.ts` baseline next to it (harness: `src/server/repositories/__tests__/goldenHarness.ts`).
- An events predicate field of a new column kind needs a row-selection case in `src/server/repositories/events.golden.test.ts`.
- Public API observation filters: v1 list and v1 count pass `allowUnindexedIoFilters: true` and accept unindexed input/output filters; v2 and MCP reject them.

## Topics and transcripts

- Before changing Topics processing, storage or costs, read `worker/src/features/topics/README.md`.
- Save Topics models, the first rule and trace idle time through `src/server/topics/setup.ts`; refresh readiness and processing caches (`src/server/topics/processing-gate.ts`) only after the transaction commits.
- Topics analyses are one-off clustering runs over a tracing filter and never change a rule's map.
- `Transcript` stays conversational; `assembleTranscriptContext` puts `executionIssues` beside it.
- `src/server/topics/render/model-input.ts` alone defines what the Topics summarizer receives; the worker and the trace "Show topics transcript" dialog share it.
- Before changing trace transcript envelopes or versions, read `src/server/eventsDispatch/README.md`. Jobs carry the stored object key as `transcriptS3Path`; readers never rebuild it.

## Queues, migrations and exports

- Keep queue payloads backward compatible during rolling deploys.
- Sharding a queue: add its shard-count env in `src/env.ts` and update the worker and web lists named in `worker/AGENTS.md`.
- When changing a cron pattern passed to `scheduleRecurringJob` (`src/server/redis/scheduleRecurringJob.ts`), append the old one to `previousPatterns` so its legacy schedule is removed.
- ClickHouse migrations follow `.agents/skills/clickhouse-best-practices/SKILL.md` and `clickhouse/migrations/README.md`.
- When a change touches columns, types or nullability read by blob storage exports (the `get*ForBlobStorageExport` repositories, the EventsQueryBuilder `export` field set) or constants they use (`LISTABLE_SCORE_TYPES` in `src/domain/scores.ts`, score data type enums), compare with the published [export to blob storage](https://langfuse.com/docs/api-and-data-platform/features/export-to-blob-storage) and [export fields](https://langfuse.com/docs/api-and-data-platform/features/blob-storage-export-fields) docs and report discrepancies.
- Contract changes that cross web, worker, ingestion or storage boundaries: consult the [architecture handbook](https://langfuse.com/handbook/product-engineering/architecture).
