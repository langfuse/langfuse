import type { AgentScope } from "../../query-ast/agentScope";
import type { PredicateOr } from "../../query-ast/predicate";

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
