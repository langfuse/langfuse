---
area: Security and performance
globs: ["**/*.ts", "**/*.rs", "**/*.sql"]
applies_when: A new read accesses ClickHouse directly or through a repository.
keywords:
  - "queryClickhouseAst"
  - "queryClickhouse"
  - "ClickHouse"
  - "query AST"
lint: {"@repo/no-restricted-clickhouse-imports": "partial"}
---

## Rule

New ClickHouse reads use the query AST inside a shared repository function and run through `queryClickhouseAst` without lint suppressions. Web and worker callers use that function rather than raw SQL or legacy query builders.

## Guidance

A dashboard and an export worker both need daily trace counts. Instead of adding raw SQL to the route and duplicating it in the worker, implement `getDailyTraceCounts` once in the shared repository. Build the project and date predicates in the query AST, execute it with `queryClickhouseAst` and call the same function from both consumers.

## When this does not apply

Existing reads outside the change need no migration. A new read added to a legacy module still uses the AST.
