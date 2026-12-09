import {
  AGENT_NAME_KEYS,
  classifyAgentObservation,
  type AgentScope,
} from "../../query-ast/agentScope";
import { fromFilterState } from "../../query-ast/filterStateCodec";
import type { Predicate } from "../../query-ast/predicate";
import type { FilterState } from "../../types";
import type { TracingSearchType } from "../../interfaces/search";
import { getClickhouseKysely } from "../query-ast/dialect";
import { queryClickhouseAst } from "../query-ast/exec";
import {
  firstMetadataValue,
  literal,
  aliasRef,
  limitBy,
  toStringValue,
  ifNull,
  tupleIn,
} from "../query-ast/extensions";
import { InvalidRequestError } from "../../errors/InvalidRequestError";
import {
  eventsPredicateSource,
  resolvePredicateSourceField,
} from "../../query-ast/sources";
import { EVENTS_FIELD_LOWERINGS } from "./events-predicate-fields";
import { lowerEventsPredicate, lowerEventsSearch } from "./events-predicate";
import { parseClickhouseUTCDateTimeFormat, TupleParam } from "./clickhouse";
import { logger } from "../logger";
import { agentScopePredicate } from "./events-agent-scope";

export const AGENT_TRACE_SPAN_LIMIT = 2000;
export const AGENT_CALL_TRACE_LIMIT = 20;
export const AGENT_CALL_SPAN_BUDGET = 10000;
export const AGENT_CALL_BUDGET_MS = 8000;

export type AgentEvidenceSelection = {
  projectId: string;
  agentScope?: AgentScope;
  filter: FilterState;
  searchQuery?: string;
  searchType?: TracingSearchType[];
  fromTimestamp: Date;
  toTimestamp: Date;
};

const selectionPredicate = (selection: AgentEvidenceSelection) => {
  for (const filter of selection.filter) {
    const field = resolvePredicateSourceField(
      eventsPredicateSource,
      filter.column,
    );
    if (
      filter.type === "positionInTrace" ||
      !field ||
      !Object.hasOwn(EVENTS_FIELD_LOWERINGS, field.id) ||
      (field.id === "metadata" &&
        !["stringObject", "numberObject", "null"].includes(filter.type))
    ) {
      throw new InvalidRequestError(
        "Calls in recent traces does not support the selected filter. Remove score, comment, topic or position filters and try again.",
      );
    }
  }
  const { predicate, search } = fromFilterState(selection);
  predicate.children.push(
    {
      kind: "condition",
      type: "datetime",
      field: { id: "startTime" },
      op: ">=",
      value: selection.fromTimestamp,
    },
    {
      kind: "condition",
      type: "datetime",
      field: { id: "startTime" },
      op: "<=",
      value: selection.toTimestamp,
    },
  );
  if (selection.agentScope)
    predicate.children.push(agentScopePredicate(selection.agentScope));
  return { predicate, search };
};

const AGENT_NAME_PAIR_LIMIT = 2000;

type AgentSpanKey = { traceId: string; spanId: string };

/**
 * Core revision discovery crosses time partitions for the bounded candidate pairs.
 * Value reads use only their latest in-period keys, so moved revisions cannot revive old labels.
 */
const latestAgentSpanKeysInPeriod = (
  pairs: AgentSpanKey[],
  fromTimestamp: Date,
  toTimestamp: Date,
) => {
  const db = getClickhouseKysely();
  const latest = db
    .selectFrom("events as revision")
    .select([
      "revision.trace_id as traceId",
      "revision.span_id as spanId",
      "revision.start_time as startTime",
      "revision.event_ts as eventTs",
      "revision.is_deleted as isDeleted",
    ])
    .where("revision.trace_id", "in", [
      ...new Set(pairs.map((pair) => pair.traceId)),
    ])
    .where((eb) =>
      tupleIn(
        eb.refTuple("revision.trace_id", "revision.span_id"),
        pairs.map((pair) => new TupleParam([pair.traceId, pair.spanId])),
      ),
    )
    .orderBy("revision.event_ts", "desc")
    .$call(
      limitBy({
        count: 1,
        columns: (eb) => [
          eb.ref("revision.project_id"),
          eb.ref("revision.trace_id"),
          eb.ref("revision.span_id"),
        ],
      }),
    )
    .as("latest_revisions");
  return db
    .selectFrom(latest)
    .select(["traceId", "spanId", "startTime", "eventTs"])
    .where("isDeleted", "=", 0)
    .where("startTime", ">=", fromTimestamp)
    .where("startTime", "<=", toTimestamp)
    .$asTuple("traceId", "spanId", "startTime", "eventTs");
};

/** Bounded potential traces; structural inspection settles current membership. */
export async function getAgentCallCandidates(
  selection: AgentEvidenceSelection,
) {
  const { predicate, search } = selectionPredicate(selection);
  if (!selection.agentScope)
    predicate.children.push({
      kind: "or",
      children: AGENT_NAME_KEYS.map((key): Predicate => ({
        kind: "condition",
        type: "stringObject",
        field: { id: "metadata", key },
        op: "is set",
        value: "",
      })),
    });
  const db = getClickhouseKysely();
  let query = db
    .selectFrom("events as e")
    .select((eb) => [
      "e.trace_id as traceId",
      eb.fn.max<Date>("e.start_time").as("lastMatchingAt"),
    ])
    .where("e.start_time", ">=", selection.fromTimestamp)
    .where("e.start_time", "<=", selection.toTimestamp)
    .where("e.is_deleted", "=", 0)
    .where((eb) => lowerEventsPredicate(eb, predicate));
  if (search) query = query.where((eb) => lowerEventsSearch(eb, search));
  const rows = await queryClickhouseAst(
    query
      .groupBy("e.trace_id")
      .orderBy(aliasRef("lastMatchingAt"), "desc")
      .orderBy("e.trace_id", "desc")
      .limit(AGENT_CALL_TRACE_LIMIT + 1),
    {
      projectId: selection.projectId,
      preferredClickhouseService: "EventsReadOnly",
      clickhouseConfigs: { request_timeout: 2500 },
      clickhouseSettings: {
        date_time_output_format: "iso",
        max_execution_time: 2,
        max_result_bytes: "1048576",
        result_overflow_mode: "throw",
      },
    },
  );
  return {
    traces: rows.slice(0, AGENT_CALL_TRACE_LIMIT),
    capped: rows.length > AGENT_CALL_TRACE_LIMIT,
  };
}

/**
 * Resolves complete ancestry across the trace's history within span, time and byte budgets.
 * Core-only bounds cross time partitions for one authorized project/trace; the identity
 * projection then uses those native bounds. No trace payload columns are selected.
 */
export async function getAgentTraceStructure(params: {
  projectId: string;
  traceId: string;
  selection?: AgentEvidenceSelection;
  limit?: number;
  timeoutMs?: number;
}) {
  const limit = Math.min(
    params.limit ?? AGENT_TRACE_SPAN_LIMIT,
    AGENT_TRACE_SPAN_LIMIT,
  );
  const match = params.selection
    ? selectionPredicate(params.selection)
    : undefined;
  const db = getClickhouseKysely();
  const deadline = Date.now() + (params.timeoutMs ?? 2500);
  const options = () => ({
    projectId: params.projectId,
    preferredClickhouseService: "EventsReadOnly" as const,
    clickhouseConfigs: { request_timeout: Math.max(1, deadline - Date.now()) },
    clickhouseSettings: {
      date_time_output_format: "iso" as const,
      max_execution_time: Math.max(0.001, (deadline - Date.now()) / 1000),
      max_result_bytes: "2097152",
      result_overflow_mode: "throw" as const,
    },
  });
  // Native scalar bounds retain the column's timezone and microsecond precision.
  // The trace identity projection remains time-pruned without a client date roundtrip.
  const traceStart = db
    .selectFrom("events as trace_bounds")
    .select((eb) => eb.fn.min<Date>("trace_bounds.start_time").as("startTime"))
    .where("trace_bounds.trace_id", "=", params.traceId);
  const traceEnd = db
    .selectFrom("events as trace_bounds")
    .select((eb) => eb.fn.max<Date>("trace_bounds.start_time").as("startTime"))
    .where("trace_bounds.trace_id", "=", params.traceId);
  const latest = db
    .selectFrom("events as e")
    .select((eb) => {
      const metadata = (key: string) =>
        firstMetadataValue(
          eb.ref("e.metadata_names"),
          eb.ref("e.metadata_values"),
          literal(key),
        );
      return [
        "e.span_id as id",
        "e.is_deleted as isDeleted",
        "e.trace_id as traceId",
        "e.parent_span_id as parentObservationId",
        "e.type as type",
        "e.name as name",
        toStringValue(eb.ref("e.start_time")).as("startTime"),
        ifNull(toStringValue(eb.ref("e.end_time")), literal("")).as("endTime"),
        metadata(AGENT_NAME_KEYS[0]).as("oiName"),
        metadata(AGENT_NAME_KEYS[1]).as("lcName"),
        metadata(AGENT_NAME_KEYS[2]).as("genAiName"),
        metadata("attributes.gen_ai.operation.name").as("operation"),
        metadata("attributes.openinference.span.kind").as("oiKind"),
        metadata("scope.name").as("scope"),
        (match
          ? eb.and([
              lowerEventsPredicate(eb, match.predicate),
              ...(match.search ? [lowerEventsSearch(eb, match.search)] : []),
            ])
          : literal(true)
        ).as("inScope"),
      ];
    })
    .where("e.trace_id", "=", params.traceId)
    .where("e.start_time", ">=", traceStart)
    .where("e.start_time", "<=", traceEnd)
    .orderBy("e.event_ts", "desc")
    .$call(
      limitBy({
        count: 1,
        columns: (eb) => [
          eb.ref("e.project_id"),
          eb.ref("e.trace_id"),
          eb.ref("e.span_id"),
        ],
      }),
    )
    .as("latest");
  const query = db
    .selectFrom(latest)
    .selectAll()
    .where("isDeleted", "=", 0)
    .orderBy("startTime", "asc")
    .orderBy("id", "asc")
    .limit(limit + 1);
  const rows = await queryClickhouseAst(query, options());
  const observations = rows.slice(0, limit).map((row) => ({
    id: row.id,
    traceId: row.traceId,
    parentObservationId: row.parentObservationId || null,
    type: row.type,
    name: row.name,
    startTime: parseClickhouseUTCDateTimeFormat(row.startTime).toISOString(),
    endTime: row.endTime
      ? parseClickhouseUTCDateTimeFormat(row.endTime).toISOString()
      : null,
    inScope: Boolean(Number(row.inScope)),
    evidence: classifyAgentObservation({
      type: row.type,
      name: row.name,
      metadata: {
        [AGENT_NAME_KEYS[0]]: row.oiName,
        [AGENT_NAME_KEYS[1]]: row.lcName,
        [AGENT_NAME_KEYS[2]]: row.genAiName,
        "attributes.gen_ai.operation.name": row.operation,
        "attributes.openinference.span.kind": row.oiKind,
        "scope.name": row.scope,
      },
    }),
  }));
  const ids = new Set(observations.map((observation) => observation.id));
  const parents = new Map(
    observations.map((observation) => [
      observation.id,
      observation.parentObservationId,
    ]),
  );
  const checked = new Set<string>();
  const complete =
    observations.length > 0 &&
    rows.length <= limit &&
    observations.every((observation) => {
      const path = new Set<string>();
      let id: string | null = observation.id;
      while (id && !checked.has(id)) {
        if (path.has(id) || !ids.has(id)) return false;
        path.add(id);
        id = parents.get(id) ?? null;
      }
      for (const visited of path) checked.add(visited);
      return true;
    });
  return { observations, complete, limit, readCount: rows.length };
}

/** Resolves capped prefixes from a bounded sample of distinct observation keys. */
export async function confirmAgentNames(params: {
  projectId: string;
  prefixes: string[];
  fromTimestamp: Date;
  toTimestamp: Date;
}) {
  const results = await Promise.all(
    AGENT_NAME_KEYS.map(async (key) => {
      const deadline = Date.now() + 2500;
      const options = () => ({
        projectId: params.projectId,
        preferredClickhouseService: "EventsReadOnly" as const,
        clickhouseConfigs: {
          request_timeout: Math.max(1, deadline - Date.now()),
        },
        clickhouseSettings: {
          max_execution_time: Math.max(0.001, (deadline - Date.now()) / 1000),
          max_result_bytes: "1048576",
          max_rows_in_set: "100000",
          set_overflow_mode: "throw" as const,
          result_overflow_mode: "throw" as const,
        },
      });
      try {
        const predicate: Predicate = {
          kind: "or",
          children: params.prefixes.map((prefix) => ({
            kind: "condition",
            type: "stringObject",
            field: { id: "metadata", key },
            op: "starts with",
            value: prefix,
          })),
        };
        const db = getClickhouseKysely();
        const candidates = await queryClickhouseAst(
          db
            .selectFrom("events as e")
            .select((eb) => [
              "e.trace_id as traceId",
              "e.span_id as spanId",
              eb.fn.max<Date>("e.start_time").as("lastMatchingAt"),
            ])
            .where("e.start_time", ">=", params.fromTimestamp)
            .where("e.start_time", "<=", params.toTimestamp)
            .where("e.is_deleted", "=", 0)
            .where((eb) => lowerEventsPredicate(eb, predicate))
            .groupBy(["e.trace_id", "e.span_id"])
            .orderBy(aliasRef("lastMatchingAt"), "desc")
            .orderBy("e.trace_id", "desc")
            .orderBy("e.span_id", "desc")
            .limit(AGENT_NAME_PAIR_LIMIT + 1),
          options(),
        );
        const pairs = candidates.slice(0, AGENT_NAME_PAIR_LIMIT);
        if (pairs.length === 0)
          return {
            key,
            rows: [] as { name: string }[],
            capped: false,
            partial: false,
          };
        const latest = db
          .selectFrom("events as e")
          .select((eb) => [
            firstMetadataValue(
              eb.ref("e.metadata_names"),
              eb.ref("e.metadata_values"),
              literal(key),
            ).as("name"),
            "e.is_deleted as isDeleted",
            eb.and([lowerEventsPredicate(eb, predicate)]).as("matches"),
          ])
          .where("e.start_time", ">=", params.fromTimestamp)
          .where("e.start_time", "<=", params.toTimestamp)
          .where("e.trace_id", "in", [
            ...new Set(pairs.map((pair) => pair.traceId)),
          ])
          .where(({ eb, refTuple }) =>
            eb(
              refTuple("e.trace_id", "e.span_id", "e.start_time", "e.event_ts"),
              "in",
              latestAgentSpanKeysInPeriod(
                pairs,
                params.fromTimestamp,
                params.toTimestamp,
              ),
            ),
          )
          .orderBy("e.event_ts", "desc")
          .$call(
            limitBy({
              count: 1,
              columns: (eb) => [
                eb.ref("e.project_id"),
                eb.ref("e.trace_id"),
                eb.ref("e.span_id"),
              ],
            }),
          )
          .as("latest");
        const rows = await queryClickhouseAst(
          db
            .selectFrom(latest)
            .select("name")
            .where("isDeleted", "=", 0)
            .where("matches", "=", true)
            .groupBy("name")
            .orderBy("name", "asc")
            .limit(101),
          options(),
        );
        return {
          key,
          rows,
          capped:
            candidates.length > AGENT_NAME_PAIR_LIMIT || rows.length > 100,
          partial: false,
        };
      } catch (error) {
        logger.warn("Agent full-name lookup unavailable", {
          projectId: params.projectId,
          error,
        });
        return {
          key,
          rows: [] as { name: string }[],
          capped: false,
          partial: true,
        };
      }
    }),
  );
  const names = new Map<string, { name: string; keys: string[] }>();
  for (const { key, rows } of results)
    for (const { name } of rows) {
      if (name.length === 0) continue;
      const current = names.get(name) ?? { name, keys: [] };
      current.keys.push(key);
      names.set(name, current);
    }
  return {
    names: [...names.values()].slice(0, 100),
    capped: names.size > 100 || results.some((result) => result.capped),
    partial: results.some((result) => result.partial),
  };
}
