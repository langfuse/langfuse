/**
 * Turns an agent scope from a request into row conditions over events read
 * as `e`. The routers and services call {@link agentScopeConditions} at the
 * server edge and hand the result to the query layer as generic extra
 * conditions, so the query layer never sees an agent scope.
 */
import type { AgentScope } from "../agentScope";
import type { PredicateOr } from "../../../query-ast/predicate";
import {
  array,
  arrayDistinct,
  arrayFilter,
  arrayLength,
  arrayMap,
  firstMetadataValue,
  literal,
} from "../../../server/query-ast/extensions";
import { AI_FEATURE_OTEL_SCOPE } from "../../../server/otel/attributes";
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
  AI_FEATURE_OTEL_SCOPE,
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
  const names = arrayFilter(
    (name) => eb(name, "!=", empty),
    [
      arrayMap(valueOf, [
        array(...AGENT_SCOPE_METADATA_KEYS.map((key) => literal(key))),
      ]),
    ],
  );
  return eb.and([
    eb(arrayLength(arrayDistinct(names)), "=", literal(1)),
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
): Condition[] {
  const eb = eventsExpressionBuilder();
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
