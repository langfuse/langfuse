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
import { firstMetadataValue, literal, aliasRef } from "../query-ast/extensions";
import { lowerEventsPredicate, lowerEventsSearch } from "./events-predicate";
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

/** Recent distinct traces with matching observations; payload columns are never selected. */
export async function getAgentCallCandidates(
  selection: AgentEvidenceSelection,
) {
  const { predicate, search } = selectionPredicate(selection);
  if (!selection.agentScope) {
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
  }
  let query = getClickhouseKysely()
    .selectFrom("events as e")
    .select((eb) => [
      "e.trace_id as traceId",
      eb.fn.min<Date>("e.start_time").as("firstMatchingAt"),
      eb.fn.max<Date>("e.start_time").as("lastMatchingAt"),
    ])
    .where((eb) => lowerEventsPredicate(eb, predicate))
    .where("e.is_deleted", "=", 0)
    .groupBy("e.trace_id")
    .orderBy(aliasRef("lastMatchingAt"), "desc")
    .orderBy("e.trace_id", "desc")
    .limit(AGENT_CALL_TRACE_LIMIT + 1);
  if (search) query = query.where((eb) => lowerEventsSearch(eb, search));
  const rows = await queryClickhouseAst(query, {
    projectId: selection.projectId,
    preferredClickhouseService: "EventsReadOnly",
    clickhouseConfigs: { request_timeout: 2500 },
    clickhouseSettings: { max_execution_time: 2, max_result_bytes: "1048576" },
  });
  return {
    traces: rows.slice(0, AGENT_CALL_TRACE_LIMIT),
    capped: rows.length > AGENT_CALL_TRACE_LIMIT,
  };
}

/** A bounded trace projection with only structure and agent identity/boundary evidence. */
export async function getAgentTraceStructure(params: {
  projectId: string;
  traceId: string;
  fromTimestamp: Date;
  toTimestamp: Date;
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
  const query = getClickhouseKysely()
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
        "e.trace_id as traceId",
        "e.parent_span_id as parentObservationId",
        "e.type as type",
        "e.name as name",
        "e.start_time as startTime",
        "e.end_time as endTime",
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
    .where("e.is_deleted", "=", 0)
    .where("e.start_time", ">=", params.fromTimestamp)
    .where("e.start_time", "<=", params.toTimestamp)
    .orderBy("e.start_time", "asc")
    .orderBy("e.span_id", "asc")
    .limit(limit + 1);
  const rows = await queryClickhouseAst(query, {
    projectId: params.projectId,
    preferredClickhouseService: "EventsReadOnly",
    clickhouseConfigs: { request_timeout: params.timeoutMs ?? 2500 },
    clickhouseSettings: {
      max_execution_time: Math.max(0.01, (params.timeoutMs ?? 2000) / 1000),
      max_result_bytes: "2097152",
      result_overflow_mode: "throw",
    },
  });
  const observations = rows.slice(0, limit).map((row) => ({
    id: row.id,
    traceId: row.traceId,
    parentObservationId: row.parentObservationId || null,
    type: row.type,
    name: row.name,
    startTime: row.startTime,
    endTime: row.endTime,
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

/** Resolves capped discovery prefixes against full stored values before creating routes. */
export async function confirmAgentNames(params: {
  projectId: string;
  prefixes: string[];
  fromTimestamp: Date;
  toTimestamp: Date;
}) {
  const results = await Promise.all(
    AGENT_NAME_KEYS.map(async (key) => {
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
      const query = getClickhouseKysely()
        .selectFrom("events as e")
        .select((eb) =>
          firstMetadataValue(
            eb.ref("e.metadata_names"),
            eb.ref("e.metadata_values"),
            literal(key),
          ).as("name"),
        )
        .where((eb) => lowerEventsPredicate(eb, predicate))
        .where("e.start_time", ">=", params.fromTimestamp)
        .where("e.start_time", "<=", params.toTimestamp)
        .where("e.is_deleted", "=", 0)
        .groupBy("name")
        .orderBy("name", "asc")
        .limit(101);
      const rows = await queryClickhouseAst(query, {
        projectId: params.projectId,
        preferredClickhouseService: "EventsReadOnly",
        clickhouseConfigs: { request_timeout: 2500 },
        clickhouseSettings: {
          max_execution_time: 2,
          max_result_bytes: "1048576",
          result_overflow_mode: "throw",
        },
      });
      return { key, rows };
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
    capped:
      names.size > 100 || results.some((result) => result.rows.length > 100),
  };
}
