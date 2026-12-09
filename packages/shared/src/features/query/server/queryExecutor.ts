import {
  // oxlint-disable-next-line @repo/no-restricted-clickhouse-imports -- existing use of the legacy ClickHouse query layer
  queryClickhouse,
  type ClickhouseQueryOpts,
} from "../../../server/repositories/clickhouse";
import { type PreferredClickhouseService } from "../../../server/clickhouse/client";
import { QueryBuilder } from "./queryBuilder";
import { type QueryType, type ViewVersion } from "../types";
import { env } from "../../../env";
import { fromFilterState } from "../../../query-ast/filterStateCodec";
import type { TracingSearchType } from "../../../interfaces/search";
import type { AgentScope } from "../../../query-ast/agentScope";
import {
  queryWindowFromRange,
  type QueryWindow,
} from "../../../server/clickhouse/queryWindow";

const MAX_QUERY_RESULT_BYTES = 10 * 1024 * 1024;

export type PreparedQuery = {
  compiledQuery: string;
  parameters: Record<string, unknown>;
  preferredClickhouseService: PreferredClickhouseService | undefined;
  tags: { projectId: string; queryWindow: QueryWindow };
  clickhouseSettings: Record<string, string>;
  usesTraceTable: boolean;
  fromTimestamp: string;
};

export async function prepareExecuteQuery(opts: {
  projectId: string;
  agentScope?: AgentScope;
  searchQuery?: string;
  searchType?: TracingSearchType[];
  query: QueryType;
  version?: ViewVersion;
  enableSingleLevelOptimization?: boolean;
}): Promise<PreparedQuery> {
  const {
    projectId,
    query,
    version = "v1",
    enableSingleLevelOptimization = false,
  } = opts;

  const chartConfig =
    (query as unknown as { config?: QueryType["chartConfig"] }).config ??
    query.chartConfig;
  const queryBuilder = new QueryBuilder(chartConfig, version);

  const { query: compiledQuery, parameters } = await queryBuilder.build(
    query,
    projectId,
    enableSingleLevelOptimization ||
      env.LANGFUSE_ENABLE_SINGLE_LEVEL_QUERY_OPTIMIZATION === "true",
    opts.agentScope,
    fromFilterState({
      filter: [],
      searchQuery: opts.searchQuery,
      searchType: opts.searchType,
    }).search ?? undefined,
  );

  // v2 score views are score-based, but can add events_core joins for
  // trace/observation dimensions. Route based on the compiled query so only
  // generated queries that actually touch events use the events readonly pool.
  const usesEventsTable =
    compiledQuery.includes("events_core") ||
    compiledQuery.includes("events_full");
  const preferredClickhouseService = usesEventsTable
    ? ("EventsReadOnly" as const)
    : undefined;

  const tags = {
    projectId,
    queryWindow: queryWindowFromRange(query.fromTimestamp, query.toTimestamp),
  };

  const clickhouseSettings: Record<string, string> = {
    date_time_output_format: "iso",
    max_result_bytes: String(MAX_QUERY_RESULT_BYTES),
    result_overflow_mode: "throw",
    ...(env.CLICKHOUSE_USE_QUERY_CONDITION_CACHE === "true"
      ? { use_query_condition_cache: "true" }
      : {}),
    max_bytes_before_external_group_by: String(
      env.CLICKHOUSE_MAX_BYTES_BEFORE_EXTERNAL_GROUP_BY,
    ),
  };

  return {
    compiledQuery,
    parameters,
    preferredClickhouseService,
    tags,
    clickhouseSettings,
    usesTraceTable: compiledQuery.includes("traces"),
    fromTimestamp: query.fromTimestamp,
  };
}

export function toClickhouseQueryOpts(
  prepared: PreparedQuery,
): Omit<ClickhouseQueryOpts, "allowLegacyEventsRead"> {
  return {
    query: prepared.compiledQuery,
    params: prepared.parameters,
    // Large filter values (e.g. long IN lists) would overflow the URL.
    useMultipartParamsAuto: true,
    clickhouseSettings: prepared.clickhouseSettings,
    tags: prepared.tags,
    preferredClickhouseService: prepared.preferredClickhouseService,
  };
}

export async function executeQuery(
  projectId: string,
  query: QueryType,
  version: ViewVersion = "v1",
  enableSingleLevelOptimization = false,
  options?: Pick<ClickhouseQueryOpts, "clickhouseSettings"> & {
    agentScope?: AgentScope;
    searchQuery?: string;
    searchType?: TracingSearchType[];
  },
): Promise<Array<Record<string, unknown>>> {
  const prepared = await prepareExecuteQuery({
    projectId,
    query,
    version,
    enableSingleLevelOptimization,
    agentScope: options?.agentScope,
    searchQuery: options?.searchQuery,
    searchType: options?.searchType,
  });

  const chOpts = toClickhouseQueryOpts(prepared);
  chOpts.clickhouseSettings = {
    ...chOpts.clickhouseSettings,
    ...options?.clickhouseSettings,
  };

  if (!prepared.usesTraceTable) {
    return queryClickhouse<Record<string, unknown>>(chOpts);
  }

  return queryClickhouse<Record<string, unknown>>({
    ...chOpts,
    query: prepared.compiledQuery,
    params: prepared.parameters,
    tags: prepared.tags,
  });
}
