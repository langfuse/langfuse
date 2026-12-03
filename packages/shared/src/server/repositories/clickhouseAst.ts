// Executor for query-AST reads. It runs only `compileClickhouseQuery` output,
// so a repository read built on the AST imports it without the lint disable
// that raw-SQL executors need. Raw SQL text and hand-built `{ sql, params }`
// objects are rejected by the type of `compiled`, and at runtime for callers
// past an `any` boundary.

import { CompiledClickhouseQuery } from "../query-ast/compile";
import { QueryCompileError } from "../query-ast/errors";
import { queryClickhouse, type ClickhouseQueryOpts } from "./clickhouse";

/**
 * Options of {@link queryClickhouseAst}: those of `queryClickhouse` with the
 * SQL text and binds replaced by one compiled query. `allowLegacyEventsRead`
 * is left out: routing never emits the bare `events` table.
 */
export type ClickhouseAstQueryOpts = Omit<
  ClickhouseQueryOpts,
  "query" | "params" | "allowLegacyEventsRead"
> & { compiled: CompiledClickhouseQuery };

/**
 * Runs a compiled query-AST select through `queryClickhouse` and returns its
 * rows. Throws `QueryCompileError` if `compiled` did not come from
 * `compileClickhouseQuery`.
 */
export async function queryClickhouseAst<T>({
  compiled,
  ...opts
}: ClickhouseAstQueryOpts): Promise<T[]> {
  if (!CompiledClickhouseQuery.isCompiled(compiled)) {
    throw new QueryCompileError(
      "queryClickhouseAst runs only compileClickhouseQuery output; raw SQL goes through queryClickhouse.",
    );
  }
  return queryClickhouse<T>({
    ...opts,
    query: compiled.sql,
    params: compiled.params,
  });
}
