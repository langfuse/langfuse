import type { AgentScope } from "../../query-ast/agentScope";
import type { PredicateOr } from "../../query-ast/predicate";

/** Matches names on this observation only, without inheriting parent metadata. */
export const agentScopePredicate = ({ name }: AgentScope): PredicateOr => ({
  kind: "or",
  children: [
    "attributes.agent.name",
    "lc_agent_name",
    "attributes.gen_ai.agent.name",
  ].map((key) => ({
    kind: "condition",
    type: "stringObject",
    field: { id: "metadata", key },
    op: "=",
    value: name,
  })),
});
