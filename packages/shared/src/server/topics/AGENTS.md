# Topics ClickHouse reads

New Topics ClickHouse reads go in `clickhouse.ts`, the module that owns Topics persistence. This is the one exception to the rule that new ClickHouse reads are repository functions ([shared package guide](../../../AGENTS.md)).

Build each new read on the query AST: `getClickhouseKysely()`, run with `queryClickhouseAst`. Don't add raw SQL strings. Read the [query-AST README](../query-ast/README.md) for usage and the [query-AST agent guide](../query-ast/AGENTS.md) before adding a ClickHouse function or helper.

Copy from these reads in `clickhouse.ts`:

- `getTopicDefinitions` and `getTopicNames`: two selects over one shared builder (`latestTopicVersions`), with an `in` list, a `Date` time window and `limitBy` for the latest version of each topic.
- `hasTopicEmbeddings`: an existence check with `literal(...)` constants and `arraySize` on the `embedding` column.
- `hasStoredTopicSummaries`: an existence check with `clickhouseSettings`.
- `getTopicTraceUnitTimeRange`: aggregates (`count()`, `min`, `max`) read as epoch milliseconds. `min` and `max` over zero rows return the epoch, not NULL, so the read returns null when `count()` is 0.

The project filter comes from `queryClickhouseAst`'s `projectId`; never write `project_id = …` yourself. `topics` and `topic_facet_summaries` have no dedup in the registry (`schema.ts`), so a read that needs each row's latest version deduplicates itself (`limitBy`).

Pin each new read's SQL with a case in `clickhouse.golden.test.ts`.
