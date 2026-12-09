import {
  AGENT_NAME_KEYS,
  AGENT_NATIVE_EXECUTION_SCOPES,
  type AgentScope,
} from "../../query-ast/agentScope";
import type { Predicate, PredicateCondition } from "../../query-ast/predicate";

/**
 * Metadata keys that carry an observation's agent name.
 * @internal Exported for the agent-scope seeder.
 */
export const AGENT_SCOPE_METADATA_KEYS = AGENT_NAME_KEYS;

const metadataEquals = (key: string, value: string): PredicateCondition => ({
  kind: "condition",
  type: "stringObject",
  field: { id: "metadata", key },
  op: "=",
  value,
});

/** Producer-specific execution markers, independent of how a span was typed. */
const agentExecutionPredicate = (): Predicate => ({
  kind: "or",
  children: [
    {
      kind: "and",
      children: [
        metadataEquals("attributes.gen_ai.operation.name", "invoke_agent"),
        {
          kind: "or",
          children: AGENT_NATIVE_EXECUTION_SCOPES.map((scope) =>
            metadataEquals("scope.name", scope),
          ),
        },
      ],
    },
    {
      kind: "and",
      children: [
        metadataEquals("attributes.openinference.span.kind", "AGENT"),
        { kind: "not", child: metadataEquals("attributes.agent.name", "") },
        {
          kind: "condition",
          type: "stringObject",
          field: { id: "metadata", key: "attributes.agent.name" },
          op: "is set",
          value: "",
        },
      ],
    },
  ],
});

/** Matches names on this observation only, without inheriting parent metadata. */
export const agentScopePredicate = ({ name, kind }: AgentScope): Predicate => {
  const membership: Predicate = {
    kind: "or",
    children: AGENT_NAME_KEYS.map((key) => metadataEquals(key, name)),
  };
  if (kind !== "runs") return membership;
  return {
    kind: "and",
    children: [
      membership,
      agentExecutionPredicate(),
      ...AGENT_NAME_KEYS.map((key): Predicate => ({
        kind: "or",
        children: [
          {
            kind: "condition",
            type: "stringObject",
            field: { id: "metadata", key },
            op: "is not set",
            value: "",
          },
          metadataEquals(key, ""),
          metadataEquals(key, name),
        ],
      })),
    ],
  };
};
