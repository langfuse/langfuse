# Dashboard query feature

The view registry, query DSL and builder behind dashboards, the Metrics API, the MCP metrics tools and monitors. The root modules (`dataModel.ts`, `types.ts`, `validateQuery.ts`) are client-safe: the web client imports them through `@langfuse/shared/query`, so server code goes under `server/`.

## Adding a view

New views run on the query AST (`astViewQuery.test.ts` freezes the views left on the SQL-text path). Copy the traces pair (`server/eventsTracesRegistry.ts`, `server/eventsTracesQuery.ts`) for a view that aggregates per entity, the observations pair for plain rows.

1. Table: register it in `../../server/query-ast/schema.ts` and declare its `dedup`: `none` for immutable or append-only tables, `limitBy` for a ReplacingMergeTree read the way production already reads it.
2. Declaration: `viewDeclaration` still requires `sql` on every dimension and measure, but an AST view never executes it. Set `alias` on every entry (outputs are named `alias ?? sql`) and set `sql` to what the registry entry renders. A per-entity view must set `aggregationFunction` on every per-entity dimension, or a single-level query selects per-event values without error.
3. Registry: a server-only `server/<view>Registry.ts` with one typed expression per dimension and measure, keyed by the declaration's names, over the base relation under one alias. `templateMeasure` with `aggregationSlot` replaces the `@@AGGn@@` templates.
4. Build: `defineAstView` in `server/<view>Query.ts`, added to `AST_VIEWS` in `server/queryBuilder.ts`. The spec supplies only what differs from the shared steps.
   - `lowerFilter` receives every filter, time-dimension ones included: the driver adds no time predicate. `source` applies `window` (bounds bind as `DateTime64(3, 'UTC')`; a `DateTime` column binds `window.instants` itself, as billable units does).
   - `plan` receives the output's and the filters' relations, both already checked against the declaration; a view that joins its filters' relations adds them to its plan, as the score views do.
   - At level `two`, `measure` returns one value per entity row: `atLevel` for a row column, a per-entity aggregate as is. A single-level-only view omits `perEntity`.
   - Entry hooks take no builder: each builds expressions with its own detached builder typed over the base relation; an entry that reads a joined relation builds one with that relation by name, as `countScores` does.
   - Generalize another view's `ast*` helper into `viewQuerySteps.ts` instead of copying it. Lay the file out like the existing ones: the `<View>Filter` type, the spec (doc in `Rows` / `Relations` / `Plan` / `Level` / `Source` paragraphs, properties in `AstView` order, hooks longer than one expression delegating to named functions), then those functions in hook order.
5. Wiring: check every reader of the view name: the Prisma enums `DashboardWidgetViews` and `MonitorView`, `web/src/features/dashboard/lib/dashboardUiTableToViewMapping.ts`, the Metrics API types and Fern definitions, and the MCP metrics schema tool.
6. Tests: `server/queryBuilder.<view>.golden.test.ts` with one case per query shape (see the header of `queryBuilder.v2-observations.golden.test.ts`), plus one executed two-level case: a `measure` missing `atLevel` selects a non-aggregate under GROUP BY, which only ClickHouse rejects.

## Rules for AST views

Read `../../server/query-ast/README.md` ("Using it") before writing AST code. The compiler rejects raw SQL, physical events tables, bare columns under a join and untenanted compiles; it does not catch these:

- Bind caller values; `literal(...)` is for code constants only, never user input. Bind dates as JS `Date`.
- Read `events_truncated` for dashboard dimensions, `events` for full values.
- Leave dedup to the registry: no FINAL or LIMIT BY in a view, except the `scores` join opt-in `$call(useFinal(["scores"]))` the events and score views use.
- Helpers take columns as `Expression<T>` (`eb.ref("e.col")`), never name strings; group and order by a SELECT alias with `aliasRef(...)`.
- Don't cast or `@ts-expect-error` a query past the types; add the missing column or helper.
- Registry types are logical, not wire types: rows arrive as JSON (dates as strings), so parse results with a read schema, not `InferResult`.
