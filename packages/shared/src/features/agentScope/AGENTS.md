# Agent scope

An extension module that narrows events reads to one agent's rows; the core query layer knows nothing about it.

- Client-safe part (`agentScope.ts`, root barrel): the request shape `agentScopeSchema` / `AgentScope`, plus `isAgentScopeSupported` and its error message for request validation.
- Server part (`agentScopeConditions.ts`, server barrel): `agentScopeConditions` turns an `AgentScope` into row conditions over the events rows `e`, which callers pass to the query layer as `extraEventsConditions`.
