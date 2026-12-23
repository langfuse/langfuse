/**
 * Turns an agent scope from a request into row conditions over events read
 * as `e`. The routers and services call {@link agentScopeConditions} at the
 * server edge and hand the result to the query layer as generic extra
 * conditions, so the query layer never sees an agent scope.
 */
import { getClickhouseKysely } from "../../../server/query-ast/dialect";
import type { StartTimeBounds } from "../../../server/repositories/events-row-selection";
import { InvalidRequestError } from "../../../errors/InvalidRequestError";
import {
  type InclusiveTimeWindow,
  NO_PRACTICAL_TIME_WINDOW_CAP_MS,
  parseTimeWindow,
} from "../../../query-ast/timeWindow";
import type { AgentScope } from "../agentScope";
import type { PredicateOr } from "../../../query-ast/predicate";
import {
  array,
  arrayDistinct,
  arrayJoinElements,
  argMax,
  groupArrayIf,
  ifElse,
  tuple,
  column,
  within,
  arrayFilter,
  arrayLength,
  arrayMap,
  firstMetadataValue,
  literal,
} from "../../../server/query-ast/extensions";
import {
  type Condition,
  eventsExpressionBuilder,
  lowerEventsPredicate,
} from "../../../server/repositories/events-predicate";
import type { EventsExpressionBuilder } from "../../../server/repositories/events-selects";

/**
 * Metadata keys that carry an observation's agent name.
 * @internal Exported for the agent-scope seeder.
 */
export const AGENT_SCOPE_METADATA_KEYS = [
  "attributes.agent.name",
  "lc_agent_name",
  "attributes.gen_ai.agent.name",
] as const;

/** Matches names on this observation only, without inheriting parent metadata. */
const agentScopePredicate = (name: string): PredicateOr => ({
  kind: "or",
  children: AGENT_SCOPE_METADATA_KEYS.map((key) => ({
    kind: "condition",
    type: "stringObject",
    field: { id: "metadata", key },
    op: "=",
    value: name,
  })),
});

/**
 * The metadata entries that mark an agent run boundary, per producer
 * convention. The run condition and its prefilter both read this one list,
 * so the prefilter never drops a row the run condition keeps.
 */
const AGENT_RUN_MARKERS = {
  genAi: { key: "attributes.gen_ai.operation.name", value: "invoke_agent" },
  openInference: { key: "attributes.openinference.span.kind", value: "AGENT" },
} as const;

/**
 * Either run marker, as a predicate: the generic metadata lowering keeps
 * its metadata skip-index prefilter, which the run condition lacks.
 */
const agentRunMarkerPredicate: PredicateOr = {
  kind: "or",
  children: Object.values(AGENT_RUN_MARKERS).map(({ key, value }) => ({
    kind: "condition",
    type: "stringObject",
    field: { id: "metadata", key },
    op: "=",
    value,
  })),
};

function nameCount(eb: EventsExpressionBuilder) {
  const keys = array(...AGENT_SCOPE_METADATA_KEYS.map((key) => literal(key)));
  return arrayLength(
    arrayDistinct(
      arrayFilter(
        (name) => eb(name, "!=", literal("")),
        [
          arrayMap(
            (key) =>
              firstMetadataValue(
                eb.ref("e.metadata_names"),
                eb.ref("e.metadata_values"),
                key,
              ),
            [keys],
          ),
        ],
      ),
    ),
  );
}

/**
 * A verified agent run: exactly one distinct non-empty name across
 * {@link AGENT_SCOPE_METADATA_KEYS}, and either a gen_ai `invoke_agent`
 * span from any producer or an openinference `AGENT` span named under
 * `attributes.agent.name`. Every key is a code constant, so it renders
 * inline:
 *
 *   length(arrayDistinct(arrayFilter(x -> x != '',
 *     arrayMap(v -> <first value of v>, array('attributes.agent.name', …))))) = 1
 *   and (<gen_ai marker>
 *     or (<openinference marker> and <first value of 'attributes.agent.name'> != ''))
 */
const agentRunCondition = (eb: EventsExpressionBuilder): Condition => {
  const valueOf = (key: Parameters<typeof firstMetadataValue>[2]) =>
    firstMetadataValue(
      eb.ref("e.metadata_names"),
      eb.ref("e.metadata_values"),
      key,
    );
  const marked = (
    marker: (typeof AGENT_RUN_MARKERS)[keyof typeof AGENT_RUN_MARKERS],
  ) => eb(valueOf(literal(marker.key)), "=", literal(marker.value));
  const empty = literal("");
  return eb.and([
    eb(nameCount(eb), "=", literal(1)),
    eb.or([
      marked(AGENT_RUN_MARKERS.genAi),
      eb.and([
        marked(AGENT_RUN_MARKERS.openInference),
        eb(valueOf(literal("attributes.agent.name")), "!=", empty),
      ]),
    ]),
  ]);
};

function eventKey(eb: EventsExpressionBuilder) {
  return tuple(
    eb.ref("e.trace_id"),
    eb.ref("e.start_time"),
    eb.ref("e.span_id"),
    eb.ref("e.event_ts"),
  );
}

/**
 * The start-time window a selection reads its keys from, inclusive at both
 * ends, so bounds `>= t and <= t` select the one instant `t`. Throws
 * `InvalidRequestError` when a bound is missing or `from > to`.
 */
function selectionWindow({ from, to }: StartTimeBounds): InclusiveTimeWindow {
  if (
    from === undefined ||
    to === undefined ||
    !Number.isFinite(from) ||
    !Number.isFinite(to)
  ) {
    throw new InvalidRequestError(
      "Agent selections require a bounded time range.",
    );
  }
  return parseTimeWindow(
    { from: new Date(from), to: new Date(to) },
    { maxSpanMs: NO_PRACTICAL_TIME_WINDOW_CAP_MS, end: "inclusive" },
  );
}

/**
 * Filter bounds that cross (`from > to`, from two start-time filters) as the
 * one instant `from`. The outer read keeps those filters and returns no rows,
 * so the key set only has to stay a valid window.
 */
function uncrossed({ from, to }: StartTimeBounds): StartTimeBounds {
  return from !== undefined && to !== undefined && from > to
    ? { from, to: from }
    : { from, to };
}

// Select keys independently of display filters. Hiding a recorded start
// must never promote a different matching row to an inferred run.
function selectedKeys(name: string, window: InclusiveTimeWindow) {
  const eb = eventsExpressionBuilder();
  const named = lowerEventsPredicate(eb, agentScopePredicate(name));
  const source = getClickhouseKysely()
    .selectFrom("events as e")
    .$call(within(column("e.start_time"), window, { bind: "utc" }))
    .where("e.trace_id", "!=", literal(""));
  // A trace can still have multiple versions of an observation until
  // background merges finish. Carry the winning version into the outer read.
  const version = eb.ref("e.event_ts");
  const latest = (condition: Condition) => argMax(condition, version);
  // Match candidates using the metadata indexes, then check every version
  // of those spans. A newer event can remove a name or execution marker.
  const span = tuple(
    eb.ref("e.trace_id"),
    eb.ref("e.start_time"),
    eb.ref("e.span_id"),
  );
  const candidates = source.where(named);
  const events = source
    .groupBy(["e.trace_id", "e.start_time", "e.span_id"])
    .having(eb(argMax(eb.ref("e.is_deleted"), version), "=", literal(0)));
  const key = tuple(
    eb.ref("e.trace_id"),
    eb.ref("e.start_time"),
    eb.ref("e.span_id"),
    eb.fn.max("e.event_ts"),
  );
  const identified = eb.and([named, eb(nameCount(eb), "=", literal(1))]);
  const observations = events
    .where(eb(span, "in", candidates.select(span.as("span_key"))))
    .having(latest(identified))
    .select([
      "e.trace_id",
      key.as("versioned_key"),
      latest(agentRunCondition(eb)).as("recorded"),
    ]);
  return getClickhouseKysely()
    .selectFrom(observations.as("o"))
    .groupBy("o.trace_id")
    .select((b) => {
      const starts = groupArrayIf(
        b.ref("o.versioned_key"),
        b.ref("o.recorded"),
      );
      const first = b.fn.min("o.versioned_key");
      return arrayJoinElements(
        ifElse(b(arrayLength(starts), ">", literal(0)), starts, array(first)),
      ).as("event_key");
    });
}

/** The legacy events host compiles key sets separately from its row predicate. */
export function agentEventSelection(scope: AgentScope | undefined) {
  const { name, selection } = scope ?? {};
  if (!selection || !name)
    return { extraEventsConditions: agentScopeConditions(scope) };
  const eb = eventsExpressionBuilder();
  return {
    eventKeys: {
      key: eventKey(eb),
      query: (bounds: StartTimeBounds) =>
        selectedKeys(name, selectionWindow(uncrossed(bounds))),
    },
    rowFlag: eb.not(agentRunCondition(eb)),
  };
}

/**
 * `scope` as row conditions over `e`, for the hosts' `extraEventsConditions`,
 * ANDed:
 * - `name`: the rows carrying that exact name under any of
 *   {@link AGENT_SCOPE_METADATA_KEYS};
 * - `requireRun: true`: the run markers (prunable by the metadata indexes),
 *   then the verified-run condition. `false` or absent adds none.
 *
 * No scope, or one with neither, yields none: the same SQL as no scope.
 */
export function agentScopeConditions(
  scope: AgentScope | undefined,
  range?: { fromTimestamp: string; toTimestamp: string },
): Condition[] {
  const eb = eventsExpressionBuilder();
  if (scope?.selection) {
    if (!scope.name || !range)
      throw new InvalidRequestError(
        "Agent selections require a name and a time range.",
      );
    return [
      eb(
        eventKey(eb),
        "in",
        selectedKeys(
          scope.name,
          selectionWindow({
            from: Date.parse(range.fromTimestamp),
            to: Date.parse(range.toTimestamp),
          }),
        ),
      ),
    ];
  }
  const conditions: Condition[] = [];
  if (scope?.name !== undefined) {
    conditions.push(lowerEventsPredicate(eb, agentScopePredicate(scope.name)));
  }
  if (scope?.requireRun) {
    // The marker predicate is redundant with the run condition but lowers to
    // terms the metadata skip indexes can use; the run condition alone reads
    // values by `indexOf` and prunes nothing. Pays only on parts without a
    // marker token.
    conditions.push(
      lowerEventsPredicate(eb, agentRunMarkerPredicate),
      agentRunCondition(eb),
    );
  }
  return conditions;
}
