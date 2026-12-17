# Topics ClickHouse reads

New Topics ClickHouse reads are repository functions, like every new ClickHouse read ([shared package guide](../../../AGENTS.md)): add them to a Topics module in the repository layer, such as [topic results](../repositories/topic-results.ts). Build each one on the query AST: `getClickhouseKysely()`, run with `queryClickhouseAst`. Don't add raw SQL strings. Read the [query-AST README](../query-ast/README.md) for usage and the [query-AST agent guide](../query-ast/AGENTS.md) before adding a ClickHouse function or helper.

Copy from these reads in `clickhouse.ts`:

- `getTopicDefinitions` and `getTopicNames`: two selects over one shared builder (`latestTopicVersions`), with an `in` list, a `Date` time window and `limitBy` for the latest version of each topic.
- `hasTopicEmbeddings`: an existence check with `literal(...)` constants and `arraySize` on the `embedding` column.
- `hasStoredTopicSummaries`: an existence check with `clickhouseSettings`.
- `getTopicTraceUnitTimeRange`: aggregates (`count()`, `min`, `max`) read as epoch milliseconds. `min` and `max` over zero rows return the epoch, not NULL, so the read returns null when `count()` is 0.

The project filter comes from `queryClickhouseAst`'s `projectId`; never write `project_id = …` yourself. The Topics tables are `perRead` ReplacingMergeTrees in the registry (`schema.ts`), so every select that reads one states its dedup or the compile throws: `dedup([table], "final")`, `dedup(["topics"], "latest")` (only `topics` declares a latest key), or `withoutDedup([table], "<why old versions are fine here>")`. A read that collapses versions itself with `limitBy` still states `withoutDedup`, with the `limitBy` as its reason (`latestTopicVersions`).

Pin each new read's SQL with a case in `clickhouse.golden.test.ts`.
