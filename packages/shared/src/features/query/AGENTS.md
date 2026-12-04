# Dashboard Query Feature (`packages/shared/src/features/query`)

- New views must compile through the ClickHouse query AST (`packages/shared/src/server/query-ast/`); never add new views on the legacy SQL-text path. See `packages/shared/src/server/query-ast/DECISIONS.md` and `astViewQuery.test.ts` (which freezes the legacy view list).
- Adding a view: define dimensions/measures in `packages/shared/src/features/query/server/`, register in `viewDeclarations` and the AST view compiler, preserve single-project tenancy injection via `compileClickhouseQuery`, and add a `*.golden.test.ts` SQL baseline.
- Never bypass `compileClickhouseQuery` or interpolate user values into raw SQL expressions.
