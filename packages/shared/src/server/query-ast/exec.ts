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

/** How long the client waits past the server's `max_execution_time`, so a server timeout reaches it as one. */
const REQUEST_TIMEOUT_SLACK_SECONDS = 15;

/**
 * Compiles `query` for `projectId` and runs it through `queryClickhouse`.
 * The rows are `WireRow<typeof query>`, inferred from the builder that runs,
 * so a call site names no row type and can't type its rows from another
 * builder.
 *
 * `opts` are the `queryClickhouse` options except `query` and `params`, which
 * come from the compile, plus:
 * - `compileOptions`: the compile's opt-ins ({@link ClickhouseCompileOptions}).
 *
 * `tags.projectId` is always `projectId`. A positive
 * `clickhouseSettings.max_execution_time` with no
 * `clickhouseConfigs.request_timeout` sets the latter to the whole seconds
 * plus 15 s.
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
    clickhouseConfigs: withDerivedRequestTimeout(opts),
    query: sql,
    params,
    tags: { ...tags, projectId },
  });
}

/**
 * `clickhouseConfigs`, plus a `request_timeout` derived from
 * `max_execution_time` when only the latter is set. Rounded up to whole
 * seconds, because `request_timeout` keys the pooled client cache.
 */
function withDerivedRequestTimeout({
  clickhouseConfigs,
  clickhouseSettings,
}: Pick<ClickhouseQueryOpts, "clickhouseConfigs" | "clickhouseSettings">) {
  const seconds = clickhouseSettings?.max_execution_time;
  // A `max_execution_time` of 0 means no limit.
  if (
    clickhouseConfigs?.request_timeout !== undefined ||
    seconds === undefined ||
    seconds <= 0
  ) {
    return clickhouseConfigs;
  }
  return {
    ...clickhouseConfigs,
    request_timeout:
      (Math.ceil(seconds) + REQUEST_TIMEOUT_SLACK_SECONDS) * 1000,
  };
}
