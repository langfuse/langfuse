# App-layer row scope: prototype findings

Throwaway spike. Not for merge. Code: branch [`mark/project-thread-b4nsun`](https://github.com/langfuse/langfuse/tree/mark/project-thread-b4nsun/packages/shared/src/server/rls-prototype).

## TL;DR

On the same data, the app-layer route returned the same rows as native DB row security in every semantic case tested (113 tests across ClickHouse 26.8 and Postgres 16, gap cases included). That covered joins (inner and left), IN subqueries, CTEs, aggregates and group by, nested includes, `_count`, `some`/`every` relation filters, updates and empty permission sets. Semantics are not the hard part, because Langfuse's ClickHouse AST already has a tenancy pass that places `project_id` in the right clause for every join shape, and the row scope rides on it. The hard part is **coverage**. Everything outside the AST and the Prisma model API bypasses the app layer silently: raw `queryClickhouse` SQL (about 78% of ClickHouse call sites per the query-path inventory: ~200 raw vs ~56 AST), Prisma `$queryRaw`/`$executeRaw` (~168 sites) and Prisma nested writes. DB-level RLS covers those for free. Some problems hit **both** routes and need product decisions whichever route we pick: attributes a table doesn't carry (team), stale row versions under the `latest` dedup, and unique-constraint existence leaks.

## What was built

| Piece | File | Size |
|---|---|---|
| Policy parser + per-project resolution (`project:(x,y) env:prod team:(a,b)`) | `rls-prototype/policy.ts` | ~80 LOC |
| ClickHouse row-scope predicate | `query-ast/rowScope.ts` | ~120 LOC |
| Hook into the existing tenancy pass + `compileClickhouseQuery(..., { rowScope })` | `query-ast/tenancy.ts`, `compile.ts` | +60 LOC |
| Prisma client extension (where, include/select, `_count`, relation filters, create/upsert checks) | `rls-prototype/prismaRowScope.ts` | ~220 LOC |
| CH tests: AST + rowScope vs native `ROW POLICY` reading `SQL_rls_*` settings | `clickhouseRowScope.test.ts` | 63 tests |
| PG tests: Prisma extension vs `CREATE POLICY` reading `set_config` GUCs | `prismaRowScope.test.ts` | 50 tests |

Each test runs the *same* query twice: (a) the app layer as the normal app user, and (b) the query without the app layer, as a dedicated DB user that has native row security. It asserts that both results are equal, and in the base cases that they match the expected rows. The existing query-ast suite (915 tests) still passes with the tenancy change.

### Policy semantics used

- Grants are ORed together, and the dimensions inside one grant are ANDed. A dimension that is absent is unrestricted, and an empty list such as `env:()` matches nothing.
- **The project dimension is a gate, not a row filter.** Every Langfuse query is single-project (the AST requires exactly one `projectId`, and the API keys and UI are per project). So `resolveRowScope(grants, projectId)` first drops the grants that don't name the project. Only env and team become row predicates. That gives `all` / `none` / `some(disjuncts)`.
- `team` has no column anywhere. The prototype maps it to a `team:<name>` tag, which only traces and events have.
- If a table lacks a column that a grant restricts, the table **fails closed**. For example, a team-restricted user sees no scores, and an env-restricted user sees no prompts or datasets.

## Q4: edge cases, app layer vs DB

| Case | App layer (prototype) | DB RLS | Notes |
|---|---|---|---|
| Inner/left join | ✅ same rows. Scope goes in WHERE or the join's ON, as the tenancy pass decides | ✅ | A hidden right side looks like "no match" on both routes. Full/cross joins are already rejected by the tenancy pass |
| IN subquery, CTE, derived table | ✅ every select is visited | ✅ | |
| Aggregates / group by | ✅ the filter runs before aggregation | ✅ | |
| Empty permission set | ✅ `none` → `0 = 1` / `projectId in []` | ✅ `[]` → no rows. **Unset setting → query error** (fails closed) | Tested: no grants, grants for another project only, `env:()` |
| Caller already filters `project_id` | ⚠️ needed a fix | ✅ | The tenancy pass skips injection when the caller already scoped `project_id`. The row scope must be added regardless, or it is silently dropped |
| ReplacingMergeTree FINAL, row edited out of scope | ✅ WHERE applies after FINAL | ✅ `apply_row_policy_after_final=1` (default) | |
| `dedup(..., "latest")`, row edited out of scope | ❌ **leaks the stale version** | ❌ **leaks too** | Both filter before `LIMIT 1 BY`, so an old in-scope version of a now-out-of-scope trace is returned. Either fix the lowering (filter after picking the latest version) or force FINAL for scoped reads |
| Spliced conditions (`compileClickhouseCondition`) | ❌ no scope | ✅ | 2 producers (events row selection, public-API observations filter); the outer query is raw |
| Legacy raw CH SQL (`queryClickhouse`) | ❌ bypass | ✅ | ~200 raw executions vs ~56 on the AST (inventory thread) |
| Prisma nested list include / select / `_count` | ✅ needs a DMMF walk | ✅ | The extension only sees the top-level model. Nested reads had to be rewritten by hand |
| Prisma to-one include | ❌ Prisma has no `where` on to-one | ✅ | Would need post-filtering or nulling |
| Relation filters `some` / `none` / `every` | ✅ rewritten (`every` → `OR [X, NOT scope]`) | ✅ | Without the rewrite, `Prompt: { some: { name: "pb" } }` is an existence oracle for hidden rows |
| Create / createMany / upsert | ✅ data checked against the scope | ✅ `WITH CHECK` | |
| update/updateMany/delete | ✅ where injected | ✅ | |
| Nested writes (`project.update({ data: { Prompt: { create } } })`) | ❌ **bypass** | ✅ | 76 nested create/connect/upsert sites |
| `$queryRaw` / `$executeRaw` | ❌ bypass | ✅ | ~168 sites |
| Unique-constraint violation on a hidden row | ❌ reveals existence | ❌ reveals existence | Inherent to both |
| Derived attributes (team lives on the trace; scores/observations lack it) | ❌ fail closed or join | ❌ same. A row policy with a subquery against traces would be expensive | **Product decision.** Denormalize team/env onto every table, or accept that those tables deny |
| Dimension missing on a table (env on prompts) | deny or ignore, by choice | same choice inside the policy SQL | **Product decision** |
| Cross-project reads | n/a (AST is single-project) | would work | Only matters if org-level views get built |
| Caller overrides the scope | ✅ impossible, the scope is compiled in | ⚠️ CH `SQL_*` settings can be overridden by `SETTINGS` in the query text. Tested: overriding returns every row | Fine while no user-authored SQL reaches CH. Settings-profile constraints would block per-query setting entirely |
| Background jobs (worker) | not affected unless opted in | the worker must connect as a bypass role | |

**So, do we get the edge-case handling for free from the DB?** Partly. Semantics (joins, subqueries, aggregates, empty sets, nested reads, writes) come free from the DB, but the AST tenancy pass already gives us almost all of that on ClickHouse, and the prototype matched the DB in every semantic case. What the DB really gives for free is **coverage of code we didn't touch**: raw SQL, nested writes, to-one includes, and any future query. It doesn't fix the derived-attribute, stale-version or existence-leak cases.

## Operational notes surfaced while testing

- **PG: scope has to be per transaction.** `set_config(..., true)` needs an interactive `$transaction` around every request's queries. Prisma can't nest interactive transactions (there is no `tx.$transaction`), and the code has ~178 interactive `$transaction` uses, so the DB route also means a refactor of transaction boundaries. Pooling details are covered in the PG benchmark thread.
- **PG: the app's table-owner role bypasses RLS.** It needs a non-owner login role, or `FORCE ROW LEVEL SECURITY`. FK cascades ignore RLS.
- **CH: per-query settings work over one shared HTTP client.** `clickhouse_settings` is passed per call, so no session or role switching is needed. Users without a row policy keep reading every row (default `users_without_row_policies_can_read_rows`). Limits and overhead are covered in the CH benchmark thread.
- **App layer: the Prisma singleton is global.** Scoping means `prisma.$extends(rowScopeExtension(projectId, scope))` for each request, or AsyncLocalStorage behind one extension.

## Effort estimate, app-layer route (rough, engineer-weeks)

| Work | Estimate |
|---|---|
| Policy model, storage, resolution, wiring into tRPC ctx / public API / MCP | 2–3 |
| Productionize the CH row-scope pass (fail-closed rules per table, fix `latest` dedup, golden tests) | 1–2 |
| **Move the ~110 user-facing raw CH reads (~200 incl. background) onto the AST**, or retrofit the legacy builders | **8–16** (dominant; it overlaps with the AST migration already under way) |
| Productionize the Prisma extension (to-one, nested writes, groupBy/aggregate edge cases, per-request client) | 2–3 |
| **Audit or rewrite ~168 `$queryRaw`/`$executeRaw` sites** | **3–5** |
| Parity and regression harness (keep these tests) plus a lint rule banning raw SQL on scoped tables | 1–2 |
| **Total** | **~17–31** |

The app route is cheap where the AST already exists and expensive everywhere else. A guard that fails closed (a lint rule or runtime assertion that every CH read went through the AST, and every PG raw query is allowlisted) is mandatory, because a missed site leaks silently.

## Q7 inputs: worth weighing before choosing

1. **Hybrid:** enforce with DB row security, which covers raw SQL and nested writes for free, and keep the AST pass to emit the same predicates as well. The predicates help with index use and make leaks visible in tests. The parity tests here show the two can agree exactly.
2. **Denormalize the policy dimensions** (env, team) onto every scoped table. Without that, both routes have to deny or join for scores, observations, prompts and datasets.
3. **Decide on missing dimensions** per table: deny or ignore.
4. **Fix the `latest` dedup** before any row-level scoping ships, on either route.
