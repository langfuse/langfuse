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

Build new ClickHouse reads with the query AST inside a shared repository function, run them with `queryClickhouseAst` (no lint disable), and call that function from web and worker. A new raw-SQL read or legacy query-builder import needs explicit human approval.

## Guidance

A dashboard and an export worker both need daily trace counts. Instead of adding raw SQL to the route and duplicating it in the worker, implement `getDailyTraceCounts` once in the shared repository. Build the project and date predicates in the query AST, execute it with `queryClickhouseAst` and call the same function from both consumers.

## When this does not apply

Raw SQL or legacy builders require explicit human approval.
