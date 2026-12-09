import type { AgentScope } from "../../query-ast/agentScope";
import type { PredicateOr } from "../../query-ast/predicate";
import { firstMetadataValue, literal } from "../query-ast/extensions";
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

/** A uniquely named execution with a producer-specific boundary marker. */
export function agentRunCondition(eb: EventsExpressionBuilder) {
  const value = (key: string) =>
    firstMetadataValue(
      eb.ref("e.metadata_names"),
      eb.ref("e.metadata_values"),
      literal(key),
    );
  const names = AGENT_SCOPE_METADATA_KEYS.map(value);
  const empty = literal("");
  return eb.and([
    eb.or(names.map((name) => eb(name, "!=", empty))),
    ...names.flatMap((name, index) =>
      names
        .slice(index + 1)
        .map((other) =>
          eb.or([
            eb(name, "=", empty),
            eb(other, "=", empty),
            eb(name, "=", other),
          ]),
        ),
    ),
    eb.or([
      eb.and([
        eb(
          value("attributes.gen_ai.operation.name"),
          "=",
          literal("invoke_agent"),
        ),
        eb.or(
          [
            "pydantic-ai",
            "gcp.vertex.agent",
            "strands.telemetry.tracer",
            "eve.agent",
          ].map((scope) => eb(value("scope.name"), "=", literal(scope))),
        ),
      ]),
      eb.and([
        eb(value("attributes.openinference.span.kind"), "=", literal("AGENT")),
        eb(value("attributes.agent.name"), "!=", empty),
      ]),
    ]),
  ]);
}
