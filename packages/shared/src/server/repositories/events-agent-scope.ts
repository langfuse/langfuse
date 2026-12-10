import type { AgentScope } from "../../query-ast/agentScope";
import type { PredicateOr } from "../../query-ast/predicate";
import {
  arrayDistinct,
  arrayFilter,
  arrayLength,
  arrayMap,
  firstMetadataValue,
  literal,
  typedValue,
} from "../query-ast/extensions";
import type { EventsExpressionBuilder } from "./events-selects";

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
export const agentScopePredicate = ({ name }: AgentScope): PredicateOr => ({
  kind: "or",
  children: AGENT_SCOPE_METADATA_KEYS.map((key) => ({
    kind: "condition",
    type: "stringObject",
    field: { id: "metadata", key },
    op: "=",
    value: name,
  })),
});

/** Internal row filters; neither field is a grouping dimension or a stored column. */
export const isAgentFilterColumn = (
  column: string,
): column is "agentName" | "isAgentRun" =>
  column === "agentName" || column === "isAgentRun";

/** Necessary marker equality, lowered canonically to retain metadata index prefilters. */
export const agentRunMarkerPredicate = (): PredicateOr => ({
  kind: "or",
  children: [
    ["attributes.gen_ai.operation.name", "invoke_agent"],
    ["attributes.openinference.span.kind", "AGENT"],
  ].map(([key, value]) => ({
    kind: "condition",
    type: "stringObject",
    field: { id: "metadata", key },
    op: "=",
    value,
  })),
});

/** A uniquely named execution with a producer-specific boundary marker. */
export function agentRunCondition(eb: EventsExpressionBuilder) {
  const value = (key: string) =>
    firstMetadataValue(
      eb.ref("e.metadata_names"),
      eb.ref("e.metadata_values"),
      literal(key),
    );
  const empty = literal("");
  const names = arrayFilter(
    (name) => eb(name, "!=", empty),
    [
      arrayMap(
        (key) =>
          firstMetadataValue(
            eb.ref("e.metadata_names"),
            eb.ref("e.metadata_values"),
            key,
          ),
        [typedValue<string[]>([...AGENT_SCOPE_METADATA_KEYS], "Array(String)")],
      ),
    ],
  );
  return eb.and([
    eb(arrayLength(arrayDistinct(names)), "=", literal(1)),
    eb.or([
      eb.and([
        eb(
          value("attributes.gen_ai.operation.name"),
          "=",
          literal("invoke_agent"),
        ),
        eb(
          eb.ref("e.scope_name"),
          "in",
          [
            "pydantic-ai",
            "gcp.vertex.agent",
            "strands.telemetry.tracer",
            "eve.agent",
          ].map((scope) => literal(scope)),
        ),
      ]),
      eb.and([
        eb(value("attributes.openinference.span.kind"), "=", literal("AGENT")),
        eb(value("attributes.agent.name"), "!=", empty),
      ]),
    ]),
  ]);
}
