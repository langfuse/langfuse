/**
 * Turns an agent scope from a request into row conditions over events read
 * as `e`. The routers and services call {@link agentScopeConditions} at the
 * server edge and hand the result to the query layer as generic extra
 * conditions, so the query layer never sees an agent scope.
 */
import { expressionBuilder } from "kysely";
import type { AgentScope } from "../../query-ast/agentScope";
import type { PredicateOr } from "../../query-ast/predicate";
import type { ClickHouseDatabase } from "../query-ast/schema";
import { type Condition, lowerEventsPredicate } from "./events-predicate";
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
const agentScopePredicate = ({ name }: { name: string }): PredicateOr => ({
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
 * The builder the conditions are built with, detached from any query: each
 * host splices them into a query that reads events as `e`.
 */
const eventsEb: EventsExpressionBuilder = expressionBuilder<
  { e: ClickHouseDatabase["events"] },
  "e"
>();

/**
 * `scope` as row conditions over `e`, for the hosts' `extraConditions`:
 * `name` matches the rows carrying that exact name under any of
 * {@link AGENT_SCOPE_METADATA_KEYS}. No scope yields none.
 */
export function agentScopeConditions(
  scope: AgentScope | undefined,
): Condition[] {
  if (!scope) return [];
  return [lowerEventsPredicate(eventsEb, agentScopePredicate(scope))];
}
