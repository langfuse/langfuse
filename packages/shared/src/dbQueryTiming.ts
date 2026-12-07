// Prisma extension that times every Postgres operation and counts the time per
// route and per query name, so Postgres load can be attributed without
// Performance Insights or sampled spans.

import { context, createContextKey, propagation } from "@opentelemetry/api";
import { Prisma } from "@prisma/client";
import { env } from "./env";
import { recordIncrement } from "./server/instrumentation";
import { logger } from "./server/logger";
import {
  CLICKHOUSE_QUERY_TAG_BAGGAGE_KEYS,
  CLICKHOUSE_ROUTE_CONTEXT_KEY,
  clickHouseQuerySurfaces,
} from "./server/clickhouse/queryTags";
import { clickHouseQueryOutcomeRouteLabel } from "./server/clickhouse/queryOutcome";

/**
 * Two counter pairs, kept apart so neither multiplies the other's cardinality:
 * route × query on one series would be unbounded in practice. Rank routes by
 * `sum:langfuse.db.route.time_ms{env:…} by {surface,route}.as_count()` and
 * queries by `sum:langfuse.db.query.time_ms{env:…} by {query}.as_count()`.
 *
 * The time is measured in the app: it includes waiting for a pooled connection
 * and the network round trip, not only the time Postgres spent on the query.
 */
const POSTGRES_ROUTE_TIME_METRIC = "langfuse.db.route.time_ms";
const POSTGRES_ROUTE_QUERIES_METRIC = "langfuse.db.route.queries";
const POSTGRES_QUERY_TIME_METRIC = "langfuse.db.query.time_ms";
const POSTGRES_QUERY_QUERIES_METRIC = "langfuse.db.query.queries";

const POSTGRES_QUERY_NAME_CONTEXT_KEY = createContextKey(
  "langfuse.postgres.query_name",
);

/** Static, tag-safe names only: `dataset_items.list_at_version`. */
const QUERY_NAME_PATTERN = /^[a-z][a-z0-9_.]{0,79}$/;

/**
 * Names the Postgres queries that `run` issues, overriding the derived name.
 * Use it on hot raw queries whose derived name (`raw.select.dataset_items`)
 * would not tell them apart. `run` is awaited inside the context because a
 * Prisma promise only starts its query once awaited.
 */
export const withPostgresQueryName = <T>(
  name: string,
  run: () => Promise<T>,
): Promise<T> =>
  context.with(
    context.active().setValue(POSTGRES_QUERY_NAME_CONTEXT_KEY, name),
    async () => await run(),
  );

const toSnakeCase = (value: string): string =>
  value.replace(/([a-z0-9])([A-Z])/g, "$1_$2").toLowerCase();

const RAW_SQL_SCAN_LIMIT = 4_000;
const RAW_VERB_PATTERN = /^([a-z]+)/i;
const RAW_TABLE_CANDIDATE_PATTERN =
  /\b(?:from|into|update|join)\s+"?([a-z_][a-z0-9_]*)"?(?:\."?([a-z_][a-z0-9_]*)"?)?/gi;

/**
 * Table names of the Prisma schema, lowercased. A raw query is attributed to the
 * first `FROM`/`INTO`/`UPDATE`/`JOIN` target that is one of them, so
 * `EXTRACT(epoch FROM created_at)` and CTE names are skipped and the tag stays
 * bounded by the schema.
 */
const POSTGRES_TABLES = new Set(
  Prisma.dmmf.datamodel.models.map((model) =>
    (model.dbName ?? model.name).toLowerCase(),
  ),
);

const stripLeadingSqlComments = (text: string): string => {
  let rest = text.trimStart();
  for (;;) {
    if (rest.startsWith("--")) {
      const end = rest.indexOf("\n");
      if (end === -1) return "";
      rest = rest.slice(end + 1).trimStart();
    } else if (rest.startsWith("/*")) {
      const end = rest.indexOf("*/", 2);
      if (end === -1) return "";
      rest = rest.slice(end + 2).trimStart();
    } else {
      return rest;
    }
  }
};

const rawTableName = (text: string): string => {
  for (const match of text.matchAll(RAW_TABLE_CANDIDATE_PATTERN)) {
    const table = (match[2] ?? match[1]).toLowerCase();
    if (POSTGRES_TABLES.has(table)) return table;
  }
  return "other";
};

/**
 * The SQL template of a raw call. Prisma hands raw operations to extensions as
 * `[strings, ...values]` for tagged templates, `[Sql]` for `Prisma.sql`
 * objects, and `[text, ...values]` for the `Unsafe` variants. Bound values are
 * never read, so customer data cannot reach a tag.
 */
const rawSqlText = (args: unknown): string | undefined => {
  const first: unknown = Array.isArray(args) ? args[0] : args;
  if (typeof first === "string") return first;
  if (Array.isArray(first)) return first.join("?");
  const strings: unknown =
    typeof first === "object" && first !== null && "strings" in first
      ? first.strings
      : undefined;
  return Array.isArray(strings) ? strings.join("?") : undefined;
};

/**
 * Raw names are derived from the statement verb and its first schema table.
 * The verb comes from SQL written in code, the table from the schema, so the
 * value set is bounded.
 */
const rawQueryName = (args: unknown): string => {
  const text = rawSqlText(args)?.slice(0, RAW_SQL_SCAN_LIMIT);
  if (!text) return "raw.other";
  const statement = stripLeadingSqlComments(text);
  const verb = RAW_VERB_PATTERN.exec(statement)?.[1]?.toLowerCase() ?? "other";
  return `raw.${verb}.${rawTableName(statement)}`;
};

const ormNameCache = new Map<string, string>();

const ormQueryName = (model: string, operation: string): string => {
  const key = `${model}.${operation}`;
  let name = ormNameCache.get(key);
  if (name === undefined) {
    name = `orm.${toSnakeCase(model)}.${toSnakeCase(operation)}`;
    ormNameCache.set(key, name);
  }
  return name;
};

const postgresQueryName = (params: {
  model?: string;
  operation: string;
  args: unknown;
}): string => {
  const explicit = context.active().getValue(POSTGRES_QUERY_NAME_CONTEXT_KEY);
  if (typeof explicit === "string" && QUERY_NAME_PATTERN.test(explicit))
    return explicit;
  if (params.model) return ormQueryName(params.model, params.operation);
  return rawQueryName(params.args);
};

const surfaceSet = new Set<string>(clickHouseQuerySurfaces);

// Route values are fixed by code (tRPC paths, REST templates, queue names), so
// the cache stays as small as the route set; the cap guards against a leak.
const ROUTE_LABEL_CACHE_MAX = 2_000;
const routeLabelCache = new Map<string, string>();

const routeLabel = (route: unknown): string => {
  if (typeof route !== "string") return clickHouseQueryOutcomeRouteLabel();
  let label = routeLabelCache.get(route);
  if (label === undefined) {
    label = clickHouseQueryOutcomeRouteLabel(route);
    if (routeLabelCache.size < ROUTE_LABEL_CACHE_MAX)
      routeLabelCache.set(route, label);
  }
  return label;
};

/**
 * Route tags of the active request, read the same way the ClickHouse outcome
 * metric reads them: the route from a context key that inbound headers cannot
 * set, the surface from baggage but only if it is a known surface.
 */
const activePostgresRouteTags = (): {
  surface: string;
  route: string;
} => {
  const active = context.active();
  const surface = propagation
    .getBaggage(active)
    ?.getEntry(CLICKHOUSE_QUERY_TAG_BAGGAGE_KEYS.surface)?.value;
  return {
    surface:
      surface !== undefined && surfaceSet.has(surface) ? surface : "unknown",
    route: routeLabel(active.getValue(CLICKHOUSE_ROUTE_CONTEXT_KEY)),
  };
};

export type PostgresQueryTiming = {
  query: string;
  surface: string;
  route: string;
  durationMs: number;
};

const recordPostgresQueryTiming = (timing: PostgresQueryTiming): void => {
  const routeTags = { surface: timing.surface, route: timing.route };
  const queryTags = { query: timing.query };
  recordIncrement(POSTGRES_ROUTE_TIME_METRIC, timing.durationMs, routeTags);
  recordIncrement(POSTGRES_ROUTE_QUERIES_METRIC, 1, routeTags);
  recordIncrement(POSTGRES_QUERY_TIME_METRIC, timing.durationMs, queryTags);
  recordIncrement(POSTGRES_QUERY_QUERIES_METRIC, 1, queryTags);
};

/**
 * Times each operation, including failed ones. Applied after the connection
 * retry extension, it runs inside it and counts every attempt.
 */
export const createPostgresQueryTimingExtension = (
  record: (timing: PostgresQueryTiming) => void = recordPostgresQueryTiming,
) =>
  Prisma.defineExtension({
    name: "postgresQueryTiming",
    query: {
      async $allOperations({ model, operation, args, query }) {
        const start = performance.now();
        try {
          return await query(args);
        } finally {
          const durationMs = performance.now() - start;
          // A metric failure must never replace the query's result or error.
          try {
            record({
              query: postgresQueryName({ model, operation, args }),
              ...activePostgresRouteTags(),
              durationMs,
            });
          } catch (error) {
            logger.debug("Failed to record Postgres query timing", { error });
          }
        }
      },
    },
  });

export const isPostgresQueryTimingEnabled = (): boolean =>
  env.LANGFUSE_POSTGRES_QUERY_METRICS_ENABLED === "true";
