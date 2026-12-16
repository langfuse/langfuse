import { type Compilable } from "kysely";

import {
  // eslint-disable-next-line @repo/no-restricted-clickhouse-imports -- shared query-AST executor: compiles the AST, then runs it through queryClickhouse
  queryClickhouse,
  type ClickhouseQueryOpts,
} from "../repositories/clickhouse";
import { type ClickHouseQueryTags } from "../clickhouse/queryTags";
import {
  compileClickhouseQuery,
  type ClickhouseCompilable,
  type ClickhouseCompileOptions,
} from "./compile";
import { type WireRow } from "./wireRow";

/**
 * Compiles `query` for `projectId` and runs it through `queryClickhouse`.
 * The rows are `WireRow<typeof query>`, inferred from the builder that runs,
 * so a call site names no row type and can't type its rows from another
 * builder.
 *
 * `opts` are the `queryClickhouse` options except `query` and `params`, which
 * come from the compile, plus `compileOptions`, the compile's opt-ins
 * ({@link ClickhouseCompileOptions}). `tags.projectId` is always `projectId`.
 */
export async function queryClickhouseAst<
  Q extends ClickhouseCompilable & Compilable<unknown>,
>(
  query: Q,
  {
    projectId,
    tags,
    compileOptions,
    ...opts
  }: Omit<ClickhouseQueryOpts, "query" | "params" | "tags"> & {
    projectId: string;
    tags?: Omit<ClickHouseQueryTags, "projectId">;
    compileOptions?: ClickhouseCompileOptions;
  },
): Promise<WireRow<Q>[]> {
  const { sql, params } = compileClickhouseQuery(
    query,
    projectId,
    "p",
    compileOptions,
  );
  return queryClickhouse<WireRow<Q>>({
    ...opts,
    query: sql,
    params,
    tags: { ...tags, projectId },
  });
}
