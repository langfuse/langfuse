# Agent Guidelines for the query AST

The Kysely ClickHouse dialect and compiler. How it works: [README](./README.md); standing rules and why: [DECISIONS](./DECISIONS.md).

## Adding a ClickHouse function

A query may call only the functions in `functions.ts`; `functionGuard.ts` rejects the rest at compile time.

1. **Allowlist.** Add the name to `ALLOWED_FUNCTIONS` in `functions.ts` if it meets the criteria in that file's header, spelled as ClickHouse spells it, one entry per combinator or `OrNull` variant. A name `functionGuard.ts` denies fails every test run at module load; don't work around that.
2. **Helper.** Add a typed helper to the matching `extensions/` topic module, next to similar ones, and re-export it from `extensions.ts`, following "New helpers go in the matching `extensions/` topic module" in [Using it](./README.md#using-it): `aggregate` or `functionCall`, a `ChExpression<T>` result typed as ClickHouse returns it, `Expression<T>` parameters, and the private `lambda()` for a higher-order function, which therefore goes in the `lambdas` topic module.
3. **Test.** Add one case to `extensions.test.ts` that compiles the helper through `compileClickhouseQuery` and asserts the exact SQL. Compiling it is also what proves the name is allowlisted. Don't add a golden baseline for a helper; the root `AGENTS.md` test policy applies.
4. **Run.** `pnpm --filter @langfuse/shared run test src/server/query-ast/extensions.test.ts`, then `pnpm exec turbo run lint --filter=@langfuse/shared`.

A one-off call can use `eb.fn("name", [...])` once the name is allowlisted, but its result is `unknown`; prefer a helper ([Escape hatches](./README.md#escape-hatches-and-their-cost)).
