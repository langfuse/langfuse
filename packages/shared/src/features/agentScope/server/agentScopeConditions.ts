/**
 * Turns an agent scope from a request into row conditions over events read
 * as `e`. The routers and services call {@link agentScopeConditions} at the
 * server edge and hand the result to the query layer as generic extra
 * conditions, so the query layer never sees an agent scope.
 */
import { getClickhouseKysely } from "../../../server/query-ast/dialect";
import type { StartTimeBounds } from "../../../server/repositories/events-row-selection";
import { InvalidRequestError } from "../../../errors/InvalidRequestError";
import type { AgentScope } from "../agentScope";
import type { PredicateOr } from "../../../query-ast/predicate";
import {
  array,
  arrayDistinct,
  arrayConcat,
  has,
  arrayJoinElements,
  argMax,
  groupArrayIf,
  ifElse,
  tuple,
  utcDateTime,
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
 * The `scope_name` of the gen_ai producers whose `invoke_agent` span is a run
 * boundary. A producer missing here loses its runs silently; whoever ships
 * agent support for a framework adds it. A producer version that names its
 * run span without `invoke_agent` (pydantic-ai 1.26) has no verified runs.
 */
const GEN_AI_RUN_PRODUCERS = [
  "pydantic-ai",
  "gcp.vertex.agent",
  "strands.telemetry.tracer",
  "eve.agent",
  "agent_framework",
] as const;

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
 * span from a known producer or an openinference `AGENT` span named under
 * `attributes.agent.name`. Every key is a code constant, so it renders
 * inline:
 *
 *   length(arrayDistinct(arrayFilter(x -> x != '',
 *     arrayMap(v -> <first value of v>, array('attributes.agent.name', …))))) = 1
 *   and ((<gen_ai marker> and e.scope_name in ('pydantic-ai', …))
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
      eb.and([
        marked(AGENT_RUN_MARKERS.genAi),
        eb(
          eb.ref("e.scope_name"),
          "in",
          GEN_AI_RUN_PRODUCERS.map((scope) => literal(scope)),
        ),
      ]),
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

// Select keys independently of display filters. Hiding a recorded start
// must never promote a different matching row to an inferred run.
function selectedKeys(
  name: string,
  selection: NonNullable<AgentScope["selection"]>,
  { from, to }: StartTimeBounds,
) {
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
  const eb = eventsExpressionBuilder();
  const named = lowerEventsPredicate(eb, agentScopePredicate(name));
  const source = getClickhouseKysely()
    .selectFrom("events as e")
    .where("e.start_time", ">=", utcDateTime(new Date(from)))
    .where("e.start_time", "<=", utcDateTime(new Date(to)))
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
  const marker = lowerEventsPredicate(eb, agentRunMarkerPredicate);
  const events = source
    .groupBy(["e.trace_id", "e.start_time", "e.span_id"])
    .having(eb(argMax(eb.ref("e.is_deleted"), version), "=", literal(0)));
  const key = tuple(
    eb.ref("e.trace_id"),
    eb.ref("e.start_time"),
    eb.ref("e.span_id"),
    eb.fn.max("e.event_ts"),
  );
  const recorded = agentRunCondition(eb);
  const names = nameCount(eb);
  const identified = eb.and([named, eb(names, "=", literal(1))]);
  const spans = (rows: typeof candidates) =>
    events.where(eb(span, "in", rows.select(span.as("span_key"))));

  switch (selection) {
    case "recorded":
      return spans(candidates.where(marker))
        .having(latest(eb.and([identified, recorded])))
        .select(key.as("event_key"));
    case "runs":
      return runKeys();
    case "attributed":
      return attributedKeys();
    default:
      throw new InvalidRequestError(
        `Unknown selection: ${selection satisfies never}`,
      );
  }

  function runKeys() {
    const observations = spans(candidates)
      .having(latest(identified))
      .select([
        "e.trace_id",
        key.as("versioned_key"),
        latest(recorded).as("recorded"),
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

  function attributedKeys() {
    // Resolve both parent hops within each trace. Keep the candidate rows
    // in one grouped read instead of repeating a subquery for every hop.
    const validId = eb("e.span_id", "!=", literal(""));
    const unnamed = eb(names, "=", literal(0));
    const call = eb("e.type", "in", ["GENERATION", "TOOL"]);
    const observations = events
      .where(eb("e.trace_id", "in", candidates.select("e.trace_id")))
      .select([
        "e.trace_id",
        "e.span_id",
        key.as("versioned_key"),
        argMax(eb.ref("e.parent_span_id"), version).as("parent"),
        latest(
          eb.and([
            validId,
            identified,
            eb.or([recorded, eb("e.type", "=", literal("AGENT"))]),
          ]),
        ).as("root"),
        latest(
          eb.and([
            validId,
            unnamed,
            eb("e.type", "=", literal("SPAN")),
            eb.not(marker),
          ]),
        ).as("step"),
        latest(eb.and([call, identified])).as("named_call"),
        latest(eb.and([call, unnamed])).as("unnamed_call"),
      ]);
    return getClickhouseKysely()
      .selectFrom(observations.as("o"))
      .groupBy("o.trace_id")
      .select((b) => {
        const id = b.ref("o.span_id");
        const parent = b.ref("o.parent");
        const key = b.ref("o.versioned_key");
        const roots = groupArrayIf(id, b.ref("o.root"));
        const step = b.ref("o.step");
        const steps = arrayFilter(
          (_, parentId) => has(roots, parentId),
          [groupArrayIf(id, step), groupArrayIf(parent, step)],
        );
        const owners = arrayConcat(roots, steps);
        const indirect = b.ref("o.unnamed_call");
        const children = arrayFilter(
          (_, parentId) => has(owners, parentId),
          [groupArrayIf(key, indirect), groupArrayIf(parent, indirect)],
        );
        return arrayJoinElements(
          arrayConcat(groupArrayIf(key, b.ref("o.named_call")), children),
        ).as("event_key");
      });
  }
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
      query: (bounds: StartTimeBounds) => selectedKeys(name, selection, bounds),
    },
    rowFlag: selection === "runs" ? eb.not(agentRunCondition(eb)) : undefined,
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
        selectedKeys(scope.name, scope.selection, {
          from: Date.parse(range.fromTimestamp),
          to: Date.parse(range.toTimestamp),
        }),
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
