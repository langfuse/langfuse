# query-ast (server)

Server-only half of the query-builder AST module: the Kysely-based ClickHouse compiler, validation passes, physical registry, execution context, and exec integration. It is internal to `packages/shared`: neither the `@langfuse/shared/src/server` barrel nor the package exports reach it (only `query-ast/schema` is exported), so web and worker reach AST reads through shared repository functions. The client-safe half (predicate AST, `FilterState` codec, semantic source registry) lives under `packages/shared/src/query-ast/`.

This folder is a compile-only ClickHouse dialect on Kysely 0.29: real `OperationNode`s for ARRAY JOIN, LIMIT BY, FINAL, and metadata map subscripts; a mandatory tenancy injection pass keyed on one `projectId`; a per-read dedup choice on ReplacingMergeTree tables and per-table dedup lowering from the registry; schema-typed selection; virtual views as WITH CTEs; catalog parity.

Two audiences: **[Using it](#using-it)** if you are calling the compiler from a
repository, **[Developing the dialect](#developing-the-dialect)** if you are
changing how it emits SQL.

## Layout

- `compile.ts` — the one supported entry point,
  `compileClickhouseQuery(query, projectId)`.
- `exec.ts` — `queryClickhouseAst(query, { projectId, … })`: compiles a select, runs it through `queryClickhouse` and types its rows from the builder (`WireRow`).
- `schemaReferences.ts` — the first pass: rejects three-part column
  references (`a.b.c`), so later passes read a qualifier as its relation.
- `outputNames.ts` — the second pass: rejects two different select-list items of one select under one alias (`t.id as x, t.name as x`), where ClickHouse would fail at run time with `MULTIPLE_EXPRESSIONS_FOR_ALIAS`.
- `ctes.ts` — the third pass: rejects CTE and FROM/JOIN names that could
  mean two relations, so later passes read every registry name as its table.
- `shadowing.ts` — the fourth pass: rejects an expression alias, ARRAY JOIN alias or lambda parameter named like a FROM/JOIN relation or CTE, and a FROM/JOIN alias named like a registry column, so `t.project_id` always reads relation `t`.
- `tenancy.ts` — the tenancy injection pass.
- `largeGroupings.ts` — rejects a GROUP BY, DISTINCT, DISTINCT ON, LIMIT BY or PARTITION BY key that carries a large value: a metadata value or payload column of `LARGE_VALUE_COLUMN_SETS` (`schema.ts`), read directly or through an alias, subquery, CTE or UNION column. A lookup of a `SHORT_METADATA_KEYS` key (`schema.ts`) by a constant name is not large. A call site that must group by a large value compiles with `{ allowLargeGroupings: true }` (DR-014).
- `schema.ts` — the physical table registry: one `defineTable` declaration per relation drives the Kysely row types (`ClickHouseDatabase`), the bind types the compiler types values and checks `sum()` / `avg()` arguments with (`TABLE_BIND_TYPES`, `NUMERIC_BIND_TYPES`) and the per-table dedup specs (`DEDUP_SPECS`) — instead of hand-maintained tables that drift.
- `scopes.ts` — name resolution: the frames around a name (select, lambda, CTE body) and `resolveColumn`, which says what the name reads there. The compiler types bound values through it (DR-013). Limitation: nothing is cached, so each read of a `select *` CTE resolves its body again. A chain of such CTEs that each read the previous one more than once compiles in time exponential in its length (about 50 ms at 14 levels, seconds at 20).
- `compiler.ts` / `transformer.ts` / `dialect.ts` / `nodes.ts` — the dialect. The compiler rejects `sum()` / `avg()` over a non-numeric column it can type: one read through its qualifier, `sql.ref`, an output alias, or a CTE or subquery column passed through unchanged. Computed outputs, untyped subcolumns (`metadata.a`), ARRAY JOIN aliases and unresolved names pass to ClickHouse unchecked.
- `extensions.ts` — the `$call` helpers (`arrayJoin`, `limitBy`, `withFill`, `dedup`, `withoutDedup`, the time range `within`) and typed ClickHouse functions and aggregates (`argMaxIf`, `countIf`, `sumMap`, `multiIf`, `metadataValue`, `firstMetadataValue`, `mapContains`, `arrayDistinct`, `countEqual`, `indexOf`, `arrayElement`, `tupleArrayField`, `arraySize`, `toNullable`, `toBool`, `cast`, `typedNull`, `formatDateTime`, `templateAggregate`, `quantile`, `histogram`, `toStartOfInterval`, `toUnixTimestamp64Milli`, `interval`, `minusInterval`, `arrayFilter`, `arrayExists`, `arrayMap`, `arrayEnumerateUniq`, `groupArrayIf`, `lowerUTF8`, `literal`, `utcDateTime`, …) that take `eb.ref(...)` expressions. `interval(count, unit)` takes an `IntervalUnit`: `minute`, `hour`, `day`, `week` or `month`.
  - The typed helpers live in the `extensions/` topic modules (`values`, `conditionals`, `strings`, `arrays`, `lambdas`, `tuples`, `maps`, `aggregates`, `grouping`, `dates`, `metadata`) and are re-exported from `extensions.ts`. Import them from `extensions.ts`. Shared builders are in `builders.ts`, which isn't re-exported.
  - The lambda helpers `arrayFilter`, `arrayExists` and `arrayMap` share one call shape, `(callback, [arrays], { params }?)`: they walk one to three arrays in step and pass the callback one parameter per array, the elements at the same position. Passing the arrays without the tuple brackets fails to compile, with the error on the callback.
  - The parameters are named `x`, `y`, `z` by default (`v` for `arrayMap` over one array). To keep the first occurrence of each metadata key: `arrayFilter((_key, n) => eb(n, "=", literal(1)), [eb.ref("e.metadata_names"), arrayEnumerateUniq(eb.ref("e.metadata_names"))])` emits `arrayFilter((x, y) -> y = 1, e.metadata_names, arrayEnumerateUniq(e.metadata_names))`.
  - `params` names them instead, one name per array; a name that ends in a digit or repeats throws: `arrayMap((name, value) => concat(name, literal("="), value), [eb.ref("e.metadata_names"), eb.ref("e.metadata_values")], { params: ["k", "u"] })` emits `arrayMap((k, u) -> concat(k, '=', u), e.metadata_names, e.metadata_values)`.
  - `indexOf` is 1-based and returns 0 on a miss; `arrayElement` at 0 or past the end returns the element type's default (`0`, `''`), not an error, so guard the lookup with an `IN` on the same array. A bound array needs its type from `typedValue`, as for `arraySize`: `arrayElement(typedValue<number[]>(versions, "Array(UInt32)"), indexOf(typedValue<string[]>(facetIds, "Array(String)"), eb.ref("s.facet_id")))` emits `{p1:Array(UInt32)}[indexOf({p2:Array(String)}, s.facet_id)]`.
- `views.ts` / `dedup.ts` — virtual views as CTEs and per-table dedup lowering.
- `dedupChoice.ts` — the pass that rejects a read of a `perRead` table that states no dedup.
- `__tests__/fixtures/catalog.ts` — test-only catalog of builder queries exercising the
  dialect's expressivity.
- `__tests__/passHarness.ts` — test-only: applies one compiler pass alone, for the pass suites ([Testing a pass](#testing-a-pass)).
- `catalog.golden.test.ts` — catalog SQL baselines.
- `DECISIONS.md` — the compiler's standing design rules, one record each, with the code and test that enforce it.
- `query-ast-readme.types.assert.ts` — every `ts` code block of this README, type-checked ([Recipes in this README compile](#recipes-in-this-readme-compile)).

The golden-SQL harness lives in `goldenHarness.ts` (it captures
SQL at the `repositories/clickhouse.ts` exec seam in test mode, then normalizes
it via `clickhouse format` + positional param names for snapshot comparison — no
ClickHouse server needed). Each migrated call site keeps its SQL baseline next to
that call site, e.g. `../repositories/environments.golden.test.ts`,
`../repositories/events.golden.test.ts`,
`../repositories/scores.golden.test.ts`, and
`../queries/clickhouse-sql/event-filter-options.golden.test.ts`.

Regenerate baselines with `-u` after an intentional SQL change. Filter by the
`.golden.test` name so every relocated suite is picked up regardless of its
directory (the same selector CI uses), not by `src/server/query-ast` — two of
the three baselines now live outside this folder:

```
pnpm --filter @langfuse/shared run test .golden.test -u
```

## CI and the `clickhouse format` version

The `*.golden.test.ts` suites need the `clickhouse` binary (the `format`
subcommand, shipped in `clickhouse-common-static`); without it they
`describe.skip`. The `tests-shared` CI job installs it pinned to **26.8.36.3**,
also pinned in `scripts/codex/cloud_services.sh`.

`clickhouse format` output is version-sensitive (e.g. how `UNION ALL` branches
are parenthesized changed between 25.x and 26.x), so the committed snapshots are
coupled to that exact version. When bumping the CI pin, regenerate the snapshots
against the new binary in the same PR, or the golden tests drift.

The CI step is **blocking**: a drift, or a failed binary install, fails the
`tests-shared` job. It selects suites by the `.golden.test` name, so a suite
must carry the `.golden.test.ts` suffix to run there.

## Using it

- **Compile only through `compileClickhouseQuery(query, projectId)`.** It is the one supported path from a builder to `{ sql, params }`; a read runs it through `queryClickhouseAst` (see below). `projectId` is required — omitting it is a compile-time type error and an empty one throws. There is no multi-project scope: a query reads one project.
- **Name a compile's placeholders only when its SQL is spliced.** `paramPrefix`, the optional third argument, defaults to `p` (`p1`, `p2`, …); a query compiled on its own keeps it. Pass a prefix of its own only when the compiled SQL is spliced into SQL that is not on the AST and binds its own parameters (`getSessionTracesFromEvents`), and merge the params of the spliced parts with `mergeClickhouseParams`, which throws when one name is bound to two values. One AST query numbers all of its placeholders once. A prefix is a plain identifier that does not end in a digit: `p` and `p1` would both name `p11` (the 11th of `p`, the 1st of `p1`).
- **Never filter `project_id` yourself.** The compile step injects
  `project_id = {projectId}` into every tenanted relation, so call sites pass
  only `projectId` (see `../repositories/environments.ts`).
- **Read events through the logical `events` relation.** Each `events` relation compiles to `events_core` unless a column reference that resolves to it reads a column `events_core` truncates (`input`, `output`, `metadata_values`, `input_length`, `output_length`); then that relation becomes `events_full`. Metadata `=` / `startsWith` predicates on `metadataValue` or `firstMetadataValue` stay on `events_core` when `metadataFilterIsEventsCoreSafe` accepts the value, as in the raw-SQL builders, and so does an `IN` of a bound string list whose every value it accepts for `=`. The `=` / `IN` rules also hold for `if(guard, nullIf(lookup, ''), NULL)`, whose guard routes on its own, and `is null` / `is not null` over it or over `nullIf(lookup, '')` stays on `events_core`: a cut entry is empty exactly when the full one is. A `metadataTokenPrefilter` / `metadataSubstringPrefilter` of the same operator and value ANDed beside an `=` comparison stays on `events_core` too, and so does an emptiness check of a truncated column (`e.input != ''`, `'' = e.output`, `e.input is not null`). `*` / `e.*` over `events` and any other unqualified truncated column are compile errors while `events` is in scope. `events_core` / `events_full` are not part of the Kysely schema, and naming them anywhere — FROM/JOIN, alias, column qualifier — is a compile error; only the routing pass writes them.
- **Read `events_truncated` to get the truncated copy on purpose** (input/output/metadata previews, dashboard dimensions). Everything outside its select's own WHERE (select, aggregate `FILTER (WHERE …)`, GROUP BY, ORDER BY, HAVING, JOIN ON, ARRAY JOIN) reads the `events_core` values whatever columns it names. It compiles to `events_core` unless that WHERE reads a truncated column by a condition the `events` rules above send to `events_full`; then it compiles to `events_full`, and every truncated column it reads outside the WHERE is cut as `events_core_mv` cuts it (`leftUTF8(e.input, 200)`, `arrayMap(v -> leftUTF8(v, 200), e.metadata_values)`, `lengthUTF8(leftUTF8(e.input, 200))`; the cuts live in `EVENTS_CORE_TRUNCATIONS`). In its WHERE, an unqualified truncated column is always a compile error. `*` and an unqualified truncated column outside the WHERE are allowed while it stays on `events_core`, and a compile error once its WHERE routes it to `events_full`.
- **Give each CTE (and view) its own plain name.** A CTE name is a plain
  identifier that is not a registry table (`traces`, `events_core`, the
  logical `events` / `events_truncated`, …) and doesn't reuse the name of a sibling or an
  enclosing CTE (a CTE is not in scope inside its own body). Every FROM/JOIN
  name is an unqualified registry table or a CTE in scope; schema-qualified
  names (`default.traces`) are rejected, since the registry describes tables
  by name only. No two FROM/JOIN items of one select share a name (alias, else table name): in `traces join scores as traces`, `traces.` reads only the alias.
  A CTE body sees only the CTEs declared before it, so
  recursive and cyclic CTEs are out. A CTE column list (`with c(a, b) as …`)
  is rejected: name the outputs in the body's select list. The passes then read every registry
  name as its table. Rename or reorder the CTEs when the compile rejects
  them; add a physical table to the registry to read it.
- **Identifiers, function and aggregate names must be plain identifiers** (`[A-Za-z_][A-Za-z0-9_]*`). The compiler writes them unquoted, so anything else fails to compile. This covers columns, tables, aliases, CTE names, and `sql.ref`; `sql.ref("e.*")` is rejected too, list the columns instead. The identifier `all` (any case) is rejected: unquoted, ClickHouse reads it as the ALL keyword (`group by all`). A positive integer after a qualifier (`x.1`) is tuple element access and compiles as is. `collate` is not supported. One opt-in exception: with `compileClickhouseQuery(query, projectId, "p", { quotedOutputAliases: true })`, an output alias of the root SELECT may be any non-empty text without a NUL byte, written quoted and escaped. Only the batch export (`buildEventsBatchExportFormattedQuery`) passes it, since its column names are the user's score names.
- **Qualify every column of a SELECT that reads several relations.** ClickHouse binds an unqualified column there to the left-most relation that has it, without an ambiguity error. So when a SELECT has more than one FROM item or JOIN (subqueries and CTE reads count; ARRAY JOIN does not), a bare name must be an output alias of that SELECT (ARRAY JOIN aliases included) or a lambda parameter; anything else throws `QueryCompileError`. An alias read inside its own expression reads the relations, so `max(timestamp) AS timestamp` throws too. Each SELECT is checked on its own relations: a single-relation subquery may use bare names.
- **Keep user-chosen output names apart from relation names.** The shadowing check rejects an output alias named like a FROM/JOIN relation or CTE, so a select whose aliases come from user data (score names in the events batch export) names every relation with a `__lf_` prefix and drops a user name equal to one of them (`EVENTS_BATCH_EXPORT_RELATION_NAMES` in `../queries/clickhouse-sql/events-batch-export-format.ts`). An ARRAY JOIN alias, a lambda parameter or an alias outside the select list named like a relation, and a FROM/JOIN alias named like a registry column, stay compile errors. The check compares relation names with expression names only, so a user name equal to a lambda parameter (`x`) compiles. ClickHouse keys an unaliased qualified column in the result by its column name (`t.number` → `number`), unless two items of one select share that name: `s.number, t.number` returns `number` and `t.number`. Renaming a relation can therefore change a result key; alias such items.
- **Do not filter `is_deleted` on the events tables.** Deletions are lightweight `DELETE`s, which ClickHouse hides from every read; nothing writes `is_deleted = 1`.
- **Every table declares who owns its dedup (`dedup` in `defineTable`, required).**
  - `none`: nothing to collapse. `events_core` and `events_full` (immutable at read time) and `billable_events` (a plain MergeTree). No LIMIT BY, no FINAL; `dedup` and `withoutDedup` do not take them.
  - `perRead`: a ReplacingMergeTree whose reads collapse versions differently per query: `traces`, `observations`, `scores` and the three topic tables. Every select that reads one states its choice, or the compile throws `QueryCompileError` naming the relation (`dedupChoice.ts`):
    - `$call(dedup(["scores"], "final"))`, FINAL on that table;
    - `$call(dedup(["scores"], "latest"))`: `dedup.ts` turns each FROM or JOIN item of the table into a subquery that keeps the latest version of each row, so the caller's WHERE, ON, aggregates, ARRAY JOIN and LIMIT BY run on one row per key, like FINAL. The key is the engine ORDER BY without `project_id`, the version the engine's (`latest` in `schema.ts`). The subquery seeks the keys with some version that passes the item's own conjuncts (`<alias>.<column>` only): the WHERE's when no join null-extends the item, and its own ON's for an inner or left join. `topic_facet_summaries`, `topic_assignments` and `topic_assignments_by_trace` declare no key and take no `"latest"`; `compileClickhouseCondition` rejects it. Where it differs from FINAL:
      - a version tie (two versions of one key with the same version value): FINAL keeps the row inserted last, `"latest"` either one;
      - `is_deleted`: FINAL drops a key whose latest version has `is_deleted = 1`, `"latest"` keeps it; nothing writes `is_deleted = 1`;
      - a reference qualified by the table name of an aliased item (`sql.ref("scores.value")` on `scores as s`) compiles under FINAL and throws under `"latest"`, whose subquery takes only the alias: qualify by the alias;
      - the seek runs each copied conjunct on every version, so one that fails on an old version (`toFloat64(assumeNotNull(s.string_value)) > 0` over an old non-numeric value) throws under `"latest"`, where FINAL returns rows;
      - an item with no conjunct of its own (an inner-joined `traces` filtered only through the join) seeks every key of the project: give it a filter of its own or use `"final"`;
    - `$call(withoutDedup(["scores"], "<why old versions are fine here>"))`, which emits nothing. The reason is required.

    Which to pick: `"final"` by default. It is what the ClickHouse docs recommend, it honours `is_deleted` and version ties like a merge, and `compileClickhouseCondition` takes it. Take `"latest"` only when the item has a selective filter of its own (a point read by id or name) and a measurement shows FINAL slower on that read; without one, its seek reads every key of the project. Take `withoutDedup` when old versions cannot change the result (a `min`/`max` over a column versions never change, an existence check), and say why.

    Each statement records an entry on its select. An entry naming a table that is not `perRead`, one the select does not read, or one another statement of the select also names throws.

    A caller's own LIMIT BY states nothing: it collapses whatever rows reach it, old versions included.

    The choice is per select: a subquery, CTE body or union operand that reads the table states its own. Within a select it is keyed by table name, not by alias: one `withoutDedup(["scores"], …)` covers both items of a self-join (`scores as a join scores as b`), and the two items cannot take different choices.
- **Value binds take their ClickHouse type from the compared column** in the table registry (`scores.value > 1` emits `{p:Float64}`, not inferred `{p:Int64}`). A `sql.ref` column is typed the same way, and a column tuple (`refTuple`, `tupleIn`) per position. Same-value binds still intern to one placeholder. A value compared to a column the compiler can't type throws `QueryCompileError`: a subcolumn or tuple element of a column (`metadata.a`), a table outside the registry (or a CTE that reads one), and an unqualified column that a relation outside the registry may provide. Bind the value with `typedValue(...)`, qualify the column with the alias of a registry relation, or add the table to the registry. An `Enum8` column binds a caller's value name as `String` (a name the enum lacks matches no row; a numeric string matches the value with that number), and its TS type is the union of its value names, parsed from the registry spelling. A SELECT alias takes the type of the column it names, also through another alias; a computed alias, an ARRAY JOIN alias, or a column no relation has, binds by value. A `*` over a join types a shared column name from the leftmost relation, as ClickHouse does.
- **Bind dates as JS `Date`**, never as pre-formatted strings. The compiler sends a `Date` as the UTC wall-clock string ingestion writes (`toClickhouseDateTime`), so binds match stored rows whatever the server timezone. Use `toDate` / `toStartOfMinute` from `extensions.ts` for date-truncated comparisons. Against a `DateTime` column (`billable_events.ingested_at`) a `Date`, alone or in an `in` list, binds in whole seconds, and one with a sub-second part or outside 1970 to 2106 throws `QueryCompileError`: round or clamp the bound first, as `ingestedAtCondition` does. A `Date` in `typedValue(...)` or a tuple goes to the client as is.
- **Inline code constants with `literal(...)`, bind everything else.** `eb("level", "=", literal("ERROR"))` renders `level = 'ERROR'`; a value that comes from a caller is a plain bind, `eb("level", "=", level)`. `literal` accepts only literal types: any other string type (`string`, a template literal type, a branded string), `number` or `boolean` fails `tsc`. A computed integer (`PREFIX.length + 1`) goes through `literalInt`, which throws on anything but a safe integer. `literal` also rejects backslashes when compiled. For a constant `IN` list (`as const`), wrap each item: `eb("data_type", "in", TYPES.map((t) => literal(t)))` renders `data_type in ('A', 'B')`. A list that mixes `literal(...)` items with bound values is rejected.
- **Run a read with `queryClickhouseAst(builder, { projectId, tags, … })`**, never `compileClickhouseQuery` plus `queryClickhouse<T>` with a hand-written row type. It compiles the builder and types each row `WireRow<typeof builder>`, inferred, so the type can't come from another builder. Registry types are logical (`DateTime64` is `Date`, so binds type-check); `WireRow` is the builder's `InferResult` with every `Date` turned into the `string` JSON sends, at any depth. Integers, `UInt64` and `count()` included, are numbers on the wire. Convert dates in the converter (`parseClickhouseUTCDateTimeFormat`). Pass a select helper through a callback, `.select((eb) => helper(eb))`: passed directly, a `scopedToEvents` helper types the row `never`, and `WireRow` turns that into a row whose only key names this fix. The callback is the rule everywhere, CTE and subquery bodies included. `WireRow` also names the fix for a helper passed directly one level down (a CTE, FROM or join subquery body of the outer query), but only there: deeper nesting, a join under `$if` and a scalar subquery stay typed silently. The list is on `SelectHelperNeedsCallback_UseSelectEbToHelperEb` in `wireRow.ts`.
- **Build shared expressions from the calling query's expression builder.** A reusable events expression or select list is wrapped in `scopedToEvents((eb) => …)` from `../repositories/events-selects.ts`, then called with the query's own `eb` in a select, `.select((eb) => traceAggregationSelects(TRACE_AGGREGATION_FIELDS)(eb))` (the callback keeps the row typed, see `WireRow` above), or inside `.where((eb) => …)` with the query's own `eb`. Keyed select lists (`traceAggregationSelects`, `sessionAggregationSelects`, `eventsRowFieldSelects`) take the fields to select: pick only what the query reads, because one selected `input`, `output` or metadata value routes a logical `events` relation, CTE bodies included, to `events_full`. That only type-checks in a query that reads a full events row as `e`, alone or beside joined relations (`events as e left join scores_agg as s`), never a narrower `e`. Columns inside such a helper are written `e.…`, so an alias of the same name in the calling query can't shadow them, and under a join the "Qualify every column" rule above rejects any column left bare. A helper typed `ExpressionBuilder<{ e: … }, "e">` checks the alias and the columns its type names, but not joins or the rest of the row: fine for a fixed small column set (`observationIoSelects` over `{ e: IoColumns }`), not a substitute for `scopedToEvents`. A module-level constant built from a detached `expressionBuilder()` loses the check entirely: helper results don't carry their table scope in their type, and Kysely's `select()` / `where()` accept any expression. A query that adds its joins conditionally builds with a detached builder typed over every relation it may join: `scoresExpressionBuilder()` in `../../features/query/server/scoresRegistry.ts` for the v2 score views, and `expressionBuilder<ObservationsDb, "e" | "scores">()` for the observations view's `countScores` measure. It type-checks a ref to a relation the query did not join. The compiler rejects that ref in any clause. In a query over one relation, `q.x` also compiles when `q` is a registry column of that relation (`metadata.keys`); a column the registry does not model must be added to it first. The compiler does not check `x`: `scores.nope` compiles, and only ClickHouse rejects the query.
- **Build a host's `extraEventsConditions` with `eventsExpressionBuilder()`** (`events-predicate.ts`), inside a function. That detached builder is the intended exception to the module-level rule above for events row conditions.
- **Helpers take columns as expressions.** A helper parameter that names a
  column is an `Expression<T>` the caller builds (`eb.ref("e.col")`), never a
  column-name string, so the calling query's builder checks the column. Don't
  cast or `@ts-expect-error` a query past the types; add the missing column or
  helper instead.
- **New helpers go in the matching `extensions/` topic module, are re-exported from `extensions.ts`, and follow the existing ones.** Declare the result as `ChExpression<T>`, not the spelled-out `ExpressionWrapper` type, and build calls through `functionCall` / `aggregate`, or compose existing helpers (`literal`, `mapFilter`, …), instead of creating `FunctionNode` / `AggregateFunctionNode` by hand. Custom nodes (`ArrayIndexNode`, `ParametricAggregateNode`, …) and operators no helper covers stay hand-built. The checklist for a new function is in [`AGENTS.md`](./AGENTS.md).
  - **`aggregate` for aggregates, `functionCall` for the rest.** The `sum`/`avg` type check (`compiler.ts`) finds aggregates by node kind (`AggregateFunctionNode`), so an aggregate built with `functionCall` slips past it.
  - **Type the result as ClickHouse returns it.** A result that is NULL for a `Nullable` argument carries the argument's `null` (`dateDiff`, `sum`); an aggregate that is NULL or NaN over no rows or all-NULL rows is `T | null` (`medianExact`, `avgIf`); integers, 64-bit included, are `number` (`count`, `cityHash64`).
  - **Higher-order functions take a callback and build the lambda with the private `lambda()`**, never a hand-written `->`, so they go in the `lambdas` topic module, an array helper too: `lambda()` is private to it. Copy `arrayFilter` (fixed parameter) or `arrayMap` (caller-named parameter, checked against `PARAM_NAME`). `lambda()` suffixes nested parameters with their depth so an inner one cannot shadow an outer one.
  - **Test a new helper with one case in `extensions.test.ts`** that compiles it through `compileClickhouseQuery` and asserts the exact SQL; add an `expectTypeOf` line to "64-bit results" when the result type is the point. `*.golden.test.ts` baselines are for migrated call sites, not helpers.
- **An array column of a left-joined relation is never NULL.** Kysely types every column on the right of a left join as nullable, but ClickHouse has no `Nullable(Array(…))` and, with the default `join_use_nulls = 0`, fills a row without a match with the column default, `[]`. Pass such a column to an array helper as `eb.ref("s.scores_avg").$notNull()`, not via `ifNull` or a cast.
- **ClickHouse-only clauses use `$call(helper())`** — not fluent builder
  methods, so they compose inside CTEs, subqueries, and views. See the recipes
  below.

### End to end: a new read

A new read is an exported function in a shared repository module, `../repositories/<feature>.ts`; web and worker call it and never build a query themselves. The smallest real ones are `getObservationIdentityByIdFromEventsTable` in `../repositories/events.ts` (a point read) and `getEnvironmentsForProject` in `environments.ts` (two queries on two services). This one lists a trace's latest observations:

<!-- region: new-read -->

```ts
import { type TimeWindow } from "../../query-ast/timeWindow";
import { getClickhouseKysely } from "../query-ast/dialect";
import { queryClickhouseAst } from "../query-ast/exec";
import { column, literal, within } from "../query-ast/extensions";
import { parseClickhouseUTCDateTimeFormat } from "./clickhouse";

export const getLatestObservationsForTrace = async (props: {
  projectId: string;
  traceId: string;
  window: TimeWindow;
}) => {
  const query = getClickhouseKysely()
    .selectFrom("events as e")
    .select(["e.span_id as id", "e.name as name", "e.start_time as startTime"])
    .where("e.trace_id", "=", props.traceId)
    .$call(within(column("e.start_time"), props.window))
    .orderBy("e.start_time", "desc")
    .limit(literal(10));

  const rows = await queryClickhouseAst(query, {
    projectId: props.projectId,
    tags: { route: "traces.getLatestObservationsForTrace" },
    preferredClickhouseService: "EventsReadOnly",
  });

  return rows.map((row) => ({
    id: row.id,
    name: row.name,
    startTime: parseClickhouseUTCDateTimeFormat(row.startTime),
  }));
};
```

- **Get the builder from `getClickhouseKysely()`.** It only compiles: never call `.execute()` or `.compile()` on it.
- **Build the select by the rules above:** no `project_id` filter, the logical `events` relation, caller values bound, code constants through `literal(...)`, an optional filter inside `.$if(...)`.
- **Take the time range as a `TimeWindow`.** Inside `packages/shared` import it relatively, as the recipe above does; web and worker import it from `@langfuse/shared`. A router gets one from `timeWindowSchema({ maxSpanMs })` in its input, so an inverted or over-long range is a 400 before any scan; other code calls `parseTimeWindow(input, { maxSpanMs })`, which throws `InvalidRequestError`. `within(column("e.start_time"), window)` adds `e.start_time >= from` and `e.start_time < to`. `within` takes no raw `{ from, to }`.
  - **The window carries its end.** `{ maxSpanMs, end: "inclusive" }` on either producer gives an `InclusiveTimeWindow`: `from <= to`, so `from == to` (one instant) is valid, and `within` reads it `<= to`. The default `TimeWindow` needs `from < to` and reads `< to`. `within` has no end option, so an empty window can't be read with `<`. Use the inclusive one only to keep a read that already ends with `<= to`.
  - **The cap.** Pass the span the product already enforces upstream; a read with no product limit passes `NO_PRACTICAL_TIME_WINDOW_CAP_MS` (years 0000-9999), never an ad-hoc large number.
  - **The binds.** `within` binds both bounds as `utcDateTime(...)` (`DateTime64(3, 'UTC')`), whatever the column's type. Langfuse requires ClickHouse to run in UTC (server and session), so a UTC bind selects the same rows as the column's own type, and every time bound (window, `WITH FILL`, filters) shares one axis. The end goes to the producer: `within(column("e.start_time"), parseTimeWindow(range, { maxSpanMs, end: "inclusive" }))` reads `>= utcDateTime(from)` and `<= utcDateTime(to)`. A range with only one bound stays a plain `.where(col, ">=", from)` or `.where(col, "<", to)`. `column("e.col")` is `(eb) => eb.ref("e.col")`, checked against the query.
  - **Without a builder.** A read that collects its WHERE conditions as expressions (the v2 score view) spreads `withinConditions(eb, column("scores.timestamp"), window)`: the same two conjuncts as `within`, in the same order.
- **Run it with `queryClickhouseAst`.** `projectId` is required; it scopes the compile and is the query's `projectId` tag. `compileOptions` takes the compile's opt-ins (`ClickhouseCompileOptions`, imported from `./compile`), such as `allowLargeGroupings` for a read that must group by a large value (DR-014): `shouldAllowLargeGroupings(projectId)` (`queryOptions.ts`) for the per-project opt-in, `true` at a call site that bounds its groups. Without it, such a key throws `QueryCompileError` at compile time, not a type error. The other options are those of `queryClickhouse`:
  - `tags.route` is optional. Without it the query carries the route its entry point set (`CLICKHOUSE_ROUTE_CONTEXT_KEY`); an explicit one overrides that and tells this query apart from the entry point's others. The other tags (`surface`, `experimentId`, …) are in `ClickHouseQueryTags` (`queryTags.ts`).
  - `preferredClickhouseService` picks the server. Events reads pass `"EventsReadOnly"`: the events read replica, else the read replica, else main, with the text-index settings full-text search needs. Traces, observations and scores reads pass `"ReadOnly"`. Omitted, it is `"ReadWrite"`, the main service. Two relations that want different services are two queries, as in `getEnvironmentsForProject`.
  - `clickhouseSettings`, `clickhouseConfigs` and the rest pass through to `queryClickhouse` unchanged.
- **Convert the rows in the repository.** Each row is `WireRow<typeof query>`, so a `Date` column arrives as a `string` (parse it with `parseClickhouseUTCDateTimeFormat`) and an integer as a number; never write the row type yourself. Decide what no rows means: a list returns `[]`, a point read throws `LangfuseNotFoundError`, as `getObservationIdentityByIdFromEventsTable` does.
- **Test it with one golden case per SQL shape.** A `<feature>.golden.test.ts` next to the repository has one `it` per `$if` or other branch; copy `environments.golden.test.ts`, which mocks the exec seam with `buildClickhouseMock` and snapshots `normalizeCapturedQueries(capturedQueries)`. Record it with `pnpm --filter @langfuse/shared run test <feature>.golden.test -u`; without the `clickhouse` binary the suite skips and records nothing ([CI and the `clickhouse format` version](#ci-and-the-clickhouse-format-version)). The golden pins `query`, `params` and `tags`, not `preferredClickhouseService` or settings. Add a ClickHouse-backed case in a web `*.servertest.ts` only when the row conversion is non-trivial, as `event-repository.servertest.ts` does for `getObservationIdentityByIdFromEventsTable`.
- **No lint disable.** `@repo/no-restricted-clickhouse-imports` does not flag `queryClickhouseAst`.

### Add a filterable column

A filterable events field touches up to five shared files, kept in step by tests. In order:

1. **`query-ast/schema.ts`**, only when the field reads a physical column the registry does not model yet: add it to the `defineTable` entry with the type from the latest migration and drop it from `UNMODELED_COLUMNS` ([Escape hatches](#escape-hatches-and-their-cost)). `query-ast-registry-ddl.servertest.ts` guards it.
2. **`eventsTable.ts` `eventsTableColsDefinition`**: the UI filter column (`id`, `name`, `type`, `aliases`, `options`). The search bar reads it directly.
3. **`sources.ts` `eventsPredicateSource.fields`**: `field(id, label, type, opts)`, at the same position as in `eventsTableCols`. `sources.test.ts` checks the order, labels, types, aliases and operators against `eventsTableCols`.
4. **`events-predicate-fields.ts` `EVENTS_FIELD_LOWERINGS`**: the WHERE lowering (`text`, `nullableText`, `array` or `scalar`, with facts such as `ngramIndexed` or `emptyEqualsNull`), columns written `e.…`. A field that needs a join or an aggregation (scores, comments) gets no entry; the host query lowers it.
5. **`mapEventsTable.ts` `eventsTableNativeUiColumnDefinitions`**: `{ uiTableName, uiTableId, clickhouseTableName: "events_proto", clickhouseSelect: eventsFieldSql("<id>") }`, how legacy `FilterList`, ORDER BY and the raw-SQL builders see the column. Without it `sources.test.ts` fails.

Then the web side: the sidebar facet in `events/config/filter-config.ts` and its options in `useEventsFilterOptions.ts` (`[]` for a numeric field). Server-provided option values go in `EVENTS_FILTER_OPTION_DEFINITIONS` in `event-filter-options.ts`, which is still a legacy raw-SQL builder, with its golden next to it.

**Tests:** `events-predicate.golden.test.ts` enumerates every field × condition type × operator on its own, so a new field needs no case there, only a snapshot update (`-u`). `events.golden.test.ts` needs a new planner filter only when the column's SQL is of a new kind (bare, quoted, expression, map expression, array, empty-equals-null, ingestion).

### When the AST can't express a query

**Extend the AST; don't route around it.** In order:

1. **A missing ClickHouse function:** add it to `ALLOWED_FUNCTIONS` (`functions.ts`) once you have checked it reads no table or server state, plus a typed `ChExpression<T>` helper in the matching `extensions/` topic module, re-exported from `extensions.ts` ([New helpers](#using-it)) and an `extensions.test.ts` case.
2. **A missing column:** a `defineTable` entry in `schema.ts`.
3. **A SELECT alias reference:** `aliasRef("alias")` or `db.dynamic.ref` ([Escape hatches](#escape-hatches-and-their-cost)).
4. **A missing clause or node kind:** a `CustomNode` with one `CUSTOM_NODE_OPS` entry in `nodes.ts` ([How ClickHouse clauses land](#how-clickhouse-clauses-land-no-fork)), with a test in each pass suite it reaches ([Testing a pass](#testing-a-pass)).
5. **Out by design**, with no AST path: free raw SQL, table functions (`clusterAllReplicas`, `remote`, `merge`), cross joins and comma FROMs, recursive or cyclic CTEs, multi-project reads, FINAL on events, `collate`, and anything but a select (inserts and commands keep `upsertClickhouse` / `commandClickhouse`).

When none of 1–4 fits, the read is a **raw-SQL read**: it imports `queryClickhouse` under an `// eslint-disable-next-line @repo/no-restricted-clickhouse-imports -- <reason>` comment, which needs explicit human approval. Splicing a compiled AST fragment into raw SQL (`paramPrefix`, `renderClickhouseExpression`, `compileClickhouseCondition`) is a step of migrating an existing read, not a way to write a new one: tenancy never sees the raw part.

### Recipes in this README compile

Every `ts` code block here is a `// #region <name>` of `query-ast-readme.types.assert.ts`, which `tsc` checks; the block's free variables (`db`, `from`, `input`, …) are parameters of the function around the region. `query-ast-readme.unit.test.ts` fails when a block, after its `<!-- region: <name> -->` marker, is not its region verbatim (dedented). To change a recipe, edit the region, run `pnpm exec oxfmt --write` on the file, and copy the region here.

### Recipes

**Write an ARRAY JOIN** (`arrayJoin` + `mapKeys`/`mapValues` from `./extensions`):

<!-- region: array-join -->

```ts
db.selectFrom("observations")
  .$call(withoutDedup(["observations"], "example: reads every row version"))
  .select("environment")
  .$call(
    arrayJoin((eb) => ({
      cost_key: mapKeys(eb.ref("cost_details")),
      cost: mapValues(eb.ref("cost_details")),
    })),
  );
// … array join mapKeys(cost_details) as cost_key, mapValues(cost_details) as cost
```

**Write a LIMIT BY** (`limitBy`):

<!-- region: limit-by -->

```ts
db.selectFrom("events")
  .select(["span_id", "project_id"])
  .orderBy("event_ts", "desc")
  .$call(
    limitBy({
      count: 1,
      columns: (eb) => [eb.ref("span_id"), eb.ref("project_id")],
    }),
  );
// … order by event_ts desc limit 1 by span_id, project_id
```

**State a read's dedup** (every read of a `perRead` table, see the dedup rule above). FINAL with `dedup(…, "final")`, never on the events relations:

<!-- region: final -->

```ts
db.selectFrom("scores as s")
  .select("s.id")
  .$call(dedup(["scores"], "final"));
// … from scores as s final
```

Or the latest version per row through a subquery the indexes still prune (`dedup(…, "latest")`). Nobody has measured it against FINAL yet; measure when the first read adopts it:

<!-- region: latest -->

```ts
db.selectFrom("scores as s")
  .select("s.id")
  .where("s.value", ">", 0.5)
  .$call(dedup(["scores"], "latest"));
// … from (select * from scores as s
//         where (toDate(s.timestamp), s.name, s.id) in (
//           select distinct toDate(s.timestamp) as key_1, s.name, s.id
//           from scores as s where s.value > {p2:Float64})
//         order by s.event_ts desc
//         limit 1 by toDate(s.timestamp), s.name, s.id) as s
//   where s.value > {p2:Float64}
```

Or say why this read may see old row versions (`withoutDedup`). A flag that turns FINAL off for some projects is a ternary: `$call(skip ? withoutDedup(["scores"], SKIP_SCORES_DEDUP_REASON) : dedup(["scores"], "final"))`.

<!-- region: without-dedup -->

```ts
db.selectFrom("scores")
  .select("environment")
  .distinct()
  .$call(
    withoutDedup(
      ["scores"],
      "distinct environments: an old row version adds at most an environment the project once used",
    ),
  );
// … from scores, no FINAL: the reason is for the reader, nothing is emitted
```

**Filter on a metadata value** (`metadataValue` — lowers `metadata[key]` to a subscript of `metadataMap`, so the last duplicate key wins; like `mapValue`, a string key is bound and a `literal(...)` key is inlined; `names` / `values` must be one relation's `metadata_names` / `metadata_values` refs, anything else throws. Events reads use `eventsMetadataValue(eb, key)` from `../repositories/events-selects.ts`):

<!-- region: metadata-value -->

```ts
const filterKey: string = input.metadataKey; // caller-supplied, so bound
db.selectFrom("events as e")
  .select("e.span_id")
  .where((eb) => eb(eventsMetadataValue(eb, filterKey), "=", "x"));
// select e.span_id from events_core as e where … and mapfromarrays(arrayreverse(e.metadata_names), arrayreverse(e.metadata_values))[{p:String}] = {p:String}
```

Selecting `metadataValue(...)` reads the truncated `metadata_values`, so it
routes that relation to `events_full`.

`firstMetadataValue` looks the key up with `indexOf`, so the first duplicate key wins, unlike `metadataValue`.

**Bucket and fill by time** (`toStartOfInterval`, `interval`, `withFill`). A JS `Date` passed to a time function binds as `DateTime64(3)`, not as the type of the column it is compared with; pass `utcDateTime(...)` for `DateTime64(3, 'UTC')` or `typedValue(...)` for another type:

<!-- region: bucket-and-fill -->

```ts
const step = interval(5, "minute");
db.selectFrom("events as e")
  .select((eb) => [
    toStartOfInterval(eb.ref("e.start_time"), step).as("bucket"),
  ])
  .groupBy(aliasRef("bucket"))
  .orderBy("bucket")
  .$call(
    withFill({
      from: toStartOfInterval(from, step),
      to: toStartOfInterval(to, step),
      step,
    }),
  );
// … order by bucket with fill from toStartOfInterval({p:DateTime64(3)}, toIntervalMinute(5)) to … step toIntervalMinute(5)
```

**Group by several key sets in one query** (`groupingSets` — the one GROUP BY item, anywhere else the compile throws; an empty set `[]` is the grand total; `grouping(...)` is 1 on the rows of a set without that key, whose value reads its type's default, `''` for a String):

<!-- region: grouping-sets -->

```ts
db.selectFrom("traces as t")
  .$call(withoutDedup(["traces"], "example: reads every row version"))
  .select((eb) => [
    "t.id",
    "t.environment",
    grouping(eb.ref("t.environment")).as("is_total"),
    count().as("n"),
  ])
  .groupBy((eb) => [
    groupingSets([
      [eb.ref("t.id"), eb.ref("t.environment")],
      [eb.ref("t.id")],
    ]),
  ]);
// … group by grouping sets ((t.id, t.environment), (t.id))
```

`rollup([...])` and `cube([...])` are the shorthands over one key list, with the same placement rule and the same `grouping(...)` bits. `rollup` groups by each prefix down to the grand total, `cube` by every subset. Neither takes an empty list, and with no matching row both return no rows, while `groupingSets` with `[]` still returns the grand total:

<!-- region: rollup-cube -->

```ts
db.selectFrom("traces as t")
  .$call(withoutDedup(["traces"], "example: reads every row version"))
  .select(["t.id", "t.environment", count().as("n")])
  .groupBy((eb) => [rollup([eb.ref("t.id"), eb.ref("t.environment")])]);
// … group by rollup(t.id, t.environment): sets (t.id, t.environment), (t.id), ()
db.selectFrom("traces as t")
  .$call(withoutDedup(["traces"], "example: reads every row version"))
  .select(["t.id", "t.environment", count().as("n")])
  .groupBy((eb) => [cube([eb.ref("t.id"), eb.ref("t.environment")])]);
// … group by cube(t.id, t.environment): adds (t.environment)
```

**Read one field of an `Array(Tuple(…))` column** (`tupleArrayField` — the
field as a subcolumn, an array with one element per tuple; the column must be a
qualified `eb.ref("<alias>.<column>")`, anything else throws):

<!-- region: tuple-array-field -->

```ts
db.selectFrom("events as e").select((eb) => [
  tupleArrayField(eb.ref("e.skills_available"), "skillName").as("names"),
]);
// select e.skills_available.skillName as names from events_core as e …
```

**Count the elements of an array column without reading them** (`arraySize` — the `size0` subcolumn, same qualified-column rule). A plain number compared to it binds by value (`Int64`), so pass the bind type with `typedValue`; the example binds `UInt32`, as the Topics reads bind embedding dimensions:

<!-- region: array-size -->

```ts
db.selectFrom("topic_facet_summaries as s")
  .$call(
    withoutDedup(
      ["topic_facet_summaries"],
      "example: reads every row version",
    ),
  )
  .select("s.trace_id")
  .where((eb) =>
    eb(
      arraySize(eb.ref("s.embedding")),
      "=",
      typedValue<number>(dims, "UInt32"),
    ),
  );
// … where s.project_id = {p1:String} and s.embedding.size0 = {p2:UInt32}
```

Arguments ClickHouse requires to be constants are inlined, never bound: pass `literal(...)` for the `formatDateTime` format, `cast` takes its target type as a string, checked by character at the call (`Enum8('a' = 1)`, `JSON(max_dynamic_paths=10)` and names containing `identifier` throw; unbalanced parentheses and unknown names fail only in ClickHouse), and `typedNull` as a fixed string. Value arguments such as the `mapValue` key are ordinary expressions; a JS value there goes through `literal(...)` (inlined) or a bound parameter like any other.

## Migrating from the legacy builders

The SQL-text builders in the `clickhouse-sql` query module and the dashboard SQL-text path are legacy. This table maps each one to what replaces it.

| Legacy                                                                                                                                                                                                                                                                                 | AST replacement                                                                                                       | Status                                                                                                         | `@deprecated` |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------- | ------------- |
| Filter classes (`StringFilter`, `NumberFilter`, `DateTimeFilter`, `StringOptionsFilter`, `CategoryOptionsFilter`, `StringObjectFilter`, `ArrayOptionsFilter`, `NullFilter`, `NumberObjectFilter`, `BooleanObjectFilter`, `BooleanFilter`), `FilterList`, `createFilterFromFilterState` | `fromFilterState` + `lowerEventsPredicate` inside the query                                                           | partial: events only; `traces`, `observations` and `scores` have none yet                                      | no            |
| `eventSearchCondition`, `clickhouseSearchCondition`                                                                                                                                                                                                                                    | `lowerEventsSearch`                                                                                                   | partial: events only                                                                                           | no            |
| `buildEventsFullTableSplitQuery`                                                                                                                                                                                                                                                       | select from the logical `events` table; the compiler routes it to `events_core` or `events_full` (`eventsRouting.ts`) | replaced                                                                                                       | yes           |
| `filtersRequireEventsFull`                                                                                                                                                                                                                                                             | the same routing (`eventsRouting.ts`)                                                                                 | replaced                                                                                                       | not yet       |
| `EventsQueryBuilder`                                                                                                                                                                                                                                                                   | `getClickhouseKysely().selectFrom("events as e")` + `eventsRowFieldSelects` + `queryClickhouseAst`                    | replaced                                                                                                       | yes           |
| `EventsAggregationQueryBuilder`                                                                                                                                                                                                                                                        | `traceAggregationSelects`                                                                                             | replaced                                                                                                       | yes           |
| `EventsSessionAggregationQueryBuilder`                                                                                                                                                                                                                                                 | `sessionAggregationSelects`                                                                                           | replaced                                                                                                       | yes           |
| `EventsAggQueryBuilder`                                                                                                                                                                                                                                                                | `.groupBy()` on `selectFrom("events as e")`                                                                           | replaced                                                                                                       | yes           |
| `CTEQueryBuilder`                                                                                                                                                                                                                                                                      | Kysely `.with()`, or `defineView` + `fromView`                                                                        | replaced                                                                                                       | yes           |
| `ExperimentsAggregationQueryBuilder`                                                                                                                                                                                                                                                   | none (`experimentAggregationSelects` in `events-selects.ts` is not exported)                                          | none yet                                                                                                       | no            |
| `orderByToClickhouseSql`                                                                                                                                                                                                                                                               | none                                                                                                                  | none yet                                                                                                       | no            |
| `buildSqlText`                                                                                                                                                                                                                                                                         | an `AstView` (`defineAstView`)                                                                                        | replaced for new views; the v1 `traces`, `observations` and scores views read the legacy tables and stay on it | yes           |

**Filter events by a `FilterState`** (`fromFilterState` returns `{ predicate, search? }`; each part lowers inside a `.where` with the query's own `eb`; `eventsRowFieldSelects` takes camelCase field keys):

<!-- region: filter-state -->

```ts
const { predicate, search } = fromFilterState({
  filter,
  searchQuery,
  searchType,
});
const query = getClickhouseKysely()
  .selectFrom("events as e")
  .select((eb) =>
    eventsRowFieldSelects(orderedFieldKeys(["id", "traceId", "startTime"]))(
      eb,
    ),
  )
  .where((eb) => lowerEventsPredicate(eb, predicate))
  .$if(search !== undefined, (qb) =>
    qb.where((eb) => lowerEventsSearch(eb, search!)),
  );
const rows = await queryClickhouseAst(query, {
  projectId,
  preferredClickhouseService: "EventsReadOnly",
});
```

Everything else in the `clickhouse-sql` module has no AST replacement yet, and `@repo/no-restricted-clickhouse-imports` rejects new imports of it.

A symbol carries `@deprecated` only when every kind of new code it serves has an AST replacement (the last column); symbols without a full replacement stay unmarked, and `@repo/no-restricted-clickhouse-imports` is what stops new value imports of them. For a marked symbol the IDE strikes through its uses and `typescript/no-deprecated` warns on new ones, except a use on a line that already carries a disable and a use through a type alias, which stay silent. Each existing use carries `// oxlint-disable-next-line typescript/no-deprecated`; once a migration removes the use, `reportUnusedDisableDirectives` flags the leftover comment, so the list of disables shrinks with the migration. To mark another symbol once its replacement is complete, add the same disable at each of its existing uses.

## Developing the dialect

Several patterns here are deliberately unusual. This is the guide for anyone
**changing** how the builder emits SQL.

### How ClickHouse clauses land (no fork)

Kysely's `OperationNodeKind` union is closed, so a first-class node kind would
need a fork. Instead each ClickHouse-only construct rides as an extra field or a
special-cased node, and the compiler/transformer are overridden to emit and
preserve it:

| Clause             | How it lands                                                                                                                                                                                                                                                                                                                                                                                                         | Fork? |
| ------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----- |
| ARRAY JOIN         | Plugin attaches `ArrayJoinNode` as an extra field on `SelectQueryNode`. `ClickHouseOperationNodeTransformer` preserves it. `ClickHouseQueryCompiler.visitSelectQuery` emits it after JOINs / before WHERE.                                                                                                                                                                                                           | no    |
| LIMIT BY           | Plugin attaches `LimitByNode` the same way. Compiler emits it after ORDER BY / before LIMIT.                                                                                                                                                                                                                                                                                                                         | no    |
| WITH FILL          | `$call(withFill({ from, to, step }))` attaches `WithFillNode` the same way. Compiler emits it right after ORDER BY, so it fills the last ORDER BY item; without an ORDER BY the compile throws.                                                                                                                                                                                                                      | no    |
| parametric agg     | `quantile` / `histogram` build a `ParametricAggregateNode`: `quantile(0.95)(x)`, the parameters inlined constants. Its name is an `IdentifierNode`, checked like any identifier. No plugin.                                                                                                                                                                                                                          | no    |
| FINAL              | `dedup(tables, "final" \| "latest")` and `withoutDedup(tables, reason)` attach a `DedupNode` field, which `dedupChoice.ts` checks. `dedup.ts` lowers a `final` entry by wrapping each FROM/JOIN item of the table in `FinalTableNode`, and a `latest` entry into a subquery. Compiler emits `final` after the wrapped expression (`scores as s final`) and nothing for the `DedupNode`.                              | no    |
| metadata subscript | Helper builds an `ArrayIndexNode` over the `metadataMap` `FunctionNode`, indexed by a string key expression (a bound value or a `literal(...)`). Transformer + compiler special-case the node. No plugin.                                                                                                                                                                                                            | no    |
| tuple subcolumn    | `tupleArrayField` builds a `TupleSubcolumnNode` over the `q.col` `ReferenceNode` and the field name; `arraySize` builds one with the field `size0`. Compiler emits `q.col.field`. Transformer walks `q.col` as an ordinary reference, so every pass counts it as a read of `col` (routing, tenancy, physical-name checks). No plugin.                                                                                | no    |
| GROUPING SETS      | `groupingSets` builds a `GroupingSetsNode` over the key expressions of each set; `rollup` / `cube` build one with `form: "rollup"` / `"cube"` over one key list. Compiler emits `grouping sets ((a, b), (a))`, `rollup(a, b)` or `cube(a, b)`, and throws unless it is the one GROUP BY item. Transformer walks every key, so every pass reads it like a plain GROUP BY key. No plugin. | no    |
| Virtual view       | Plugin rewrites `selectFrom(viewName)` into a WITH CTE. Outer types only expose the view's selected columns.                                                                                                                                                                                                                                                                                                         | no    |

These are real node objects whose children are traced Kysely
`FunctionNode`/`ColumnNode`/`ValueNode`/`IdentifierNode` values — not `RawNode`
string splices. Any plugin using the default `OperationNodeTransformer` would
drop them, so ours overrides `transformSelectQuery` to keep them. Upstream is
not patched.

`FinalTableNode`, `ArrayIndexNode`, `GroupingSetsNode`, `ParametricAggregateNode` and `TupleSubcolumnNode` sit in ordinary node slots, so they form the `CustomNode` union in `nodes.ts`. One table there, `CUSTOM_NODE_OPS`, holds each kind's `transform` and `compile`; the transformer and the compiler both dispatch through it. A new kind joins the union and adds one entry: a missing entry is a `tsc` error. Builders wrap a new node with `asOperationNode`, the only cast for these kinds.

### Kysely never runs — it only compiles

`getClickhouseKysely()` returns a `Kysely` instance wired to a `DummyDriver` with SQLite adapter/introspector stand-ins (`dialect.ts`). Nothing ever connects or executes. The only supported output path is `compileClickhouseQuery(query, projectId)` → `{ sql, params }`, which `queryClickhouseAst` hands to `queryClickhouse`. Do **not** call `.execute()` / `.compile()` directly: the compiler refuses any tree that did not go through the tenancy pass.

### Tenancy injection — how the choke point works

`compileClickhouseQuery(query, projectId)` is the only supported compile path,
and it is where tenancy is enforced:

1. A missing/empty `projectId` throws (`QueryCompileError`) — `projectId` is a
   required parameter, so omitting it is also a compile-time type error.
   `SchemaReferencePlugin` rejects three-part column references (`a.b.c`; use
   `tupleArrayField` for a tuple field). `DuplicateOutputNamePlugin` then
   rejects with `QueryCompileError` two select-list items of one select under
   one alias whose expressions differ as written (`t.id as x, t.name as x`);
   one expression twice under one alias, and unaliased items, pass.
   `CteNamePlugin` then rejects the CTE names the rules above forbid; it runs
   after those two. A
   FROM/JOIN name that resolves to no registry table or CTE in scope, a schema-qualified name, and a name two FROM/JOIN items of one select share, throw `UnscopedRelationError`; naming errors throw
   `QueryCompileError`. `NameShadowingPlugin` then rejects names ClickHouse could resolve before a relation (see `shadowing.ts`) with `UnscopedRelationError`. A root that is not a select (delete, update, insert) throws `QueryCompileError` before any pass runs.
2. `DedupChoicePlugin` rejects a select that reads a `perRead` table without stating its dedup (`dedup(…, "final")`, `dedup(…, "latest")` or `withoutDedup`), and a statement it cannot honour. It only checks.
   `DedupLoweringPlugin` then wraps each FROM or JOIN item named in a `"final"` entry in FINAL, and turns each one named in a `"latest"` entry into its latest-version subquery (`dedup.ts`). It runs before tenancy, so tenancy scopes the generated selects like any other.
3. `TenancyInjectionPlugin` walks every FROM/JOIN and injects
   `project_id = {projectId}` on each tenanted physical table, unless the tree
   already carries a predicate that _proves_ that scope: the equality's value
   must equal `projectId`, and — when more than one tenanted relation is
   in scope — the column must be table-qualified. A qualified predicate covers a
   relation only when the qualifier matches its alias (if aliased) or its table
   name (if not) — so `scores AS traces` joined to `traces AS t` still scopes
   both. It then identity-stamps the tree (`WeakSet`); a copied
   `langfuseTenancy` property is not a valid stamp.
   Each scope goes in the clause that filters only that table, so the rows a join null-extends it in (`project_id = ''`) stay (`filteringClause`, DR-012): an inner or left join's table in its own ON; the FROM table or a right join's table in WHERE, or, when a later join null-extends it, in the ON of the first later inner or right join (`from a right join b` scopes `a` in the ON, `b` in WHERE). A full join's ON filters neither side, so a full join's table, or one a full join null-extends first, throws `UnscopedRelationError`; read it through a subquery, which tenancy scopes in its own WHERE. Every other join type throws it: a cross join, since ClickHouse has no `CROSS JOIN … ON`, and lateral, apply and USING joins, which are not ClickHouse SQL.
   A select with more than one FROM item (`selectFrom([a, b])`) throws it too: ClickHouse reads `from a, b` as a cross join, so write an inner join with an explicit ON condition.
4. `ClickHouseQueryCompiler` refuses to emit SQL unless that identity stamp is
   present, so `qb.compile()` without the plugin also fails. Value binds take
   their ClickHouse type from the compared column's registry entry when one is
   in scope (`scores.value > 1` → `{p:Float64}`).
5. A FROM/JOIN source that is neither a table reference nor a subquery throws `UnscopedRelationError`: raw SQL (``selectFrom(sql`...`)``) and table functions such as `remote()`, `clusterAllReplicas()`, `merge()`.
6. Raw SQL compiles only in two shapes, checked by the compiler (`visitRaw`) on every entry point:
   - a column reference, `sql.ref("t.col")` (no text around one reference), which every pass reads like `eb.ref` in an expression slot. As a FROM/JOIN source, a CTE body or a UNION/INTERSECT/EXCEPT operand it throws `UnscopedRelationError`;
   - an ORDER BY direction, `asc` / `desc`, as `orderBy("t.col", "desc")` builds it.

   Any other raw SQL throws `UnscopedRelationError`: `` sql`…` `` templates, `sql.raw`, `sql.lit`, `sql.id`, `sql.table`, `sql.join`, and `modifyFront` / `modifyEnd`. Their text could read a relation the tenancy pass never sees or leave its slot (`1 = 1 --`). Use builder expressions, a function from `extensions.ts` (or `eb.fn` for one on the allowlist), a constant helper from `extensions.ts` (`literal(...)`, `typedValue(...)`, `emptyMap()`), or a bound value.

Every pass and the compiler read a FROM/JOIN item through `describeRelation`
(`relations.ts`): it peels one FINAL and then one alias, so `scores as s final`
is the table `scores` under alias `s`. Any other nesting (an alias around
FINAL, FINAL around FINAL) is neither a table nor a subquery, and step 5
rejects it. A new relation shape is handled there, once.

So query bodies here never filter `project_id` by hand — it is redundant, and
forgetting it is impossible.

### Why `$call(helper())`, not a fluent `.arrayJoin(...)` method

A real method would have to exist on _every_ builder instance, including the
native Kysely builders that `.with((qb) => …)`, subquery, and `defineView`
callbacks hand you. Getting that requires either forking Kysely's whole builder
graph or globally mutating its prototype via an internal `kysely/dist/...`
import (blocked here by Kysely's `exports` map under NodeNext). A curried helper
is a plain function of a builder, so it works in any of those positions — which
is exactly why ARRAY JOIN / LIMIT BY / FINAL compose inside CTEs, subqueries,
and views.
`composition.test.ts` locks that property in.

**`arrayJoin` widens the row type.** Each `{ alias: arrayExpr }` entry is added
to the builder's output row, so an outer query over a CTE body can reference the
produced column and a typo on the alias is a compile error. The element _value_
type is `unknown`: Kysely's `Expression<T>` hides its type argument from
inference. Precise value types would need a branded array-expression wrapper on
`mapKeys` / `mapValues` / etc. — not done yet. `types.assert.ts` pins the
widening behavior.

**`arrayJoin` (clause) ≠ `arrayJoin()` (function).** ClickHouse has both. The helper here builds the ARRAY JOIN _clause_. The row-expanding SELECT _function_ is `arrayJoinElements(array)`.

### Escape hatches and their cost

- `aliasRef("alias")` (`extensions.ts`) — references a SELECT alias that is not a schema column (ClickHouse allows `GROUP BY`/expression reuse of aliases; Kysely's types do not model it), as a column reference node with `.as(…)`. Prefer it to `sql.ref("alias")`, which renders the same reference wrapped in raw SQL. Both are untyped — a typo reaches ClickHouse unchecked. Use sparingly. `db.dynamic.ref("alias")` is the same reference as an unaliased select item (`select costType` beside an `array join … as costType`, where the bare spelling only matches the legacy SQL, since ClickHouse also accepts `costType as costType`).
- `eb.fn("ch_function", [...])` — a ClickHouse function by name. The name must be on `ALLOWED_FUNCTIONS` (`functions.ts`), since a function can read a table or server state. The return type defaults to `unknown`; no arity or return checking.
- New columns — add them to the table registry in `schema.ts` (one `defineTable` entry per relation) as queries need them. That single declaration drives the row types, the runtime column-type map, and the tenanted-table set. Take each type from the latest ClickHouse migration, `Nullable(…)` kept and `LowCardinality(T)` registered as `T`: binds take their type from it. A physical column the registry does not model is listed in `UNMODELED_COLUMNS` in `schema.ts`. `query-ast-registry-ddl.servertest.ts` fails when a migration adds a column to a registered table that is in neither, and prints the `defineTable` line to paste; model it or list it. It also fails on a declared column whose type differs from ClickHouse, and on an `UNMODELED_COLUMNS` entry that is modeled or no longer exists.

### The one Kysely-internals coupling (upgrade hazard)

`compiler.ts` wraps Kysely's `protected readonly` `visitNode` / `nodeStack` to dispatch each `CustomNode` (`ArrayIndexNode` for `metadata[key]`, `FinalTableNode` for `FINAL`, `GroupingSetsNode` for `GROUPING SETS`, `ROLLUP` and `CUBE`, `ParametricAggregateNode` for `quantile(0.95)(x)`, `TupleSubcolumnNode` for `q.col.field`) through `compileCustomNode`, because they are not Kysely's closed `OperationNode` kinds. Kysely is pinned to **0.29.9** for this reason. Re-verify this hack on any Kysely bump; it is the single place that reaches past Kysely's documented surface. Everything else (plugins, dialect, transformer overrides) uses public or documented-protected API.

### Types are asserted at compile time

`types.assert.ts` holds `tsc`-only assertions (schema typing, view opacity,
arrayJoin widening, limitBy / dedup preservation). It is never run: `tsc`
checks it through the package's `include`, and knip treats `*types.assert.ts`
as an entry. `@ts-expect-error` lines there must stay live.

### Testing a pass

Production compiles through `compileClickhouseQuery` and `compileClickhouseCondition`, which run every pass of `compilerPasses`. `renderClickhouseExpression` and `renderClickhouseSelections` run none: they render a fragment with no FROM of its own (a subquery or raw relation throws) for a raw-SQL query that owns the FROM, so there is nothing for tenancy, routing or dedup to act on.

A pass's guarantee is tested with only that pass applied, so another pass cannot mask a gap in it. `passHarness.ts` (test-only) applies one pass (`applyPassOnly(query, pass)`) and renders the tree with no further pass (`renderPassOutput(node)`). A row check runs that SQL in `clickhouse local` with `substituteNamedParams` and `executeClickhouseLocal` from `goldenHarness.ts`. The suites, with the pass each applies:

- tenancy, `new TenancyInjectionPlugin(projectId)` from `./tenancy`: `tenancy.golden.test.ts`, every join type × FROM table or subquery × ON scope, caller WHERE scope or a caller WHERE on `project_id` that does not scope, plus reads in an IN subquery, a scalar subquery and a CTE body, each rejected or executed with no other project's row surviving; the other tenancy rejections in "tenancy injection" in `nodes.test.ts`;
- dedup lowering, `new DedupLoweringPlugin()` from `./dedup`: `dedup.test.ts`, the SQL per item position and join type; "marks FINAL only on the named tables" in `composition.test.ts`; `dedup.golden.test.ts` runs `dedup(…, "latest")` with every pass on ReplacingMergeTree tables with unmerged versions and checks it returns the rows FINAL returns, per read shape;
- dedup choice, `new DedupChoicePlugin()` from `./dedupChoice`: `dedupChoice.test.ts`, every relation slot and statement, and each misuse rejected;
- routing, `new EventsTableRoutingPlugin()` from `./eventsRouting`: "routing pass alone" in `eventsRouting.test.ts`;
- duplicate output names, `new DuplicateOutputNamePlugin()` from `./outputNames`: `outputNames.test.ts`;
- CTE names, `new CteNamePlugin()` from `./ctes`: the CTE-name rejections in `nodes.test.ts`;
- schema references, `new SchemaReferencePlugin()` from `./schemaReferences`: `schemaReferences.test.ts`;
- large groupings, `new LargeGroupingPlugin(false)` from `./largeGroupings`: `largeGroupings.test.ts`, each key slot and each way a key reaches a large column, rejected; the opt-in is tested through `compileClickhouseQuery` in the same file;
- ARRAY JOIN, LIMIT BY, WITH FILL and views are builder plugins, not passes: "builder plugins alone" in `composition.test.ts` renders the builder's own tree, `renderPassOutput(query.toOperationNode())`, and checks each clause survives each pass, views attaching where called.

"compiler passes in production" in `extensions.test.ts` holds `compilerPasses` to the passes these suites test, in order, and checks both entry points run each one. Its first test lists the pass classes by hand: a new pass goes into `compilerPasses`, that list and a suite of its own.

### Verifying changes

The two positional filters cover the dialect unit tests under this folder plus
every `.golden.test` suite (two of which now live in `../repositories/` and
`../queries/clickhouse-sql/`):

```
CLICKHOUSE_BIN=clickhouse pnpm --filter @langfuse/shared run test src/server/query-ast .golden.test
```

The `*.golden.test.ts` suites assert `compile(AST) ≡ referenceSQL` after
`clickhouse format`, so they need a local `clickhouse` binary and otherwise
`describe.skip`. `composition.test.ts` asserts on raw compiler output and runs
everywhere. After an intentional SQL change, regenerate golden baselines with
`-u` (see [Layout](#layout) above).
