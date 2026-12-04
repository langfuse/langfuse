# Bug: two different Map values in one query bind as one value

The query-AST compiler in `packages/shared/src/server/query-ast` turns a Kysely query into ClickHouse SQL with named bind placeholders such as `{p2:String}`. Equal values bound in one compile share a placeholder.

When one compile compares a `Map(...)` column against two different object values, for example on `scores`:

```ts
eb.or([eb("metadata", "=", { k: "a" }), eb("metadata", "=", { k: "b" })])
```

the compiled SQL reuses one placeholder for both comparisons, so the second comparison silently matches `{ k: "a" }` as well. The params hold only the first value.

Expected: different object values bind as separate placeholders, each carrying its own value. Equal values still share a placeholder, and strings, numbers, dates, tuples and arrays bind exactly as they do today.

Fix the compiler and add a regression test.
