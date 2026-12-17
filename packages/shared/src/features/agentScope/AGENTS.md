# Agent scope

An extension module that narrows events reads to one agent's rows; the core query layer knows nothing about it.

- Client-safe part (`agentScope.ts`, root barrel): the request shape `agentScopeSchema` / `AgentScope`, plus `isAgentScopeSupported` and its error message for request validation.
- Direct scope matches an exact name across the three stored aliases, verified starts (`requireRun: true`), or both. The Agents-only `selection` requires a name and a bounded period. `runs` selects all recognized starts or the earliest unambiguous named observation per trace if there are none. `recorded` selects only the starts. `attributed` selects named model and tool calls and unlabeled calls directly under an agent or through one unmarked step.
- The server barrel exports `agentScopeConditions` for direct predicates and v2 observation dashboards, and `agentEventSelection` for events lists and counts. Resolve the latest event versions and select keys before applying display filters, pagination or time buckets. Keep the key subquery under the project-scoped AST compiler. Only the events service maps the generic row flag to `isInferred`.
