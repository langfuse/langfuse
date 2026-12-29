# Evaluators v2

This is the new version of evaluations that uses a new data model.
The old change used:

- `eval_templates` (definition of an evaluator)
- `job_configurations` (variable mapping and which events it runs against)

The new data model is

- Evaluator
- Rule (basically the old `job_configuration`)
- Rule assignments (association table handling the n:m relationship)

FACET evaluators are internal and must be excluded from user-facing evaluator and rule queries.

## Rule visibility

- Every evaluation-rule read must go through `visibleRuleWhere` (in `server/rules/ruleRepository.ts`). It is the single place that hides FACET-assigned rules and, unless the caller opts in, trace and session transcript rules.
- The tRPC rule router opts into `trace_transcript` rules (via `includeTraceTranscriptRules`) behind the trace transcript evals gate; the public REST API and the MCP rule tools opt in unconditionally and name them `target: "trace"`. Evaluator reads and writes that return rule assignments take a `ruleVisibility` the same way; public REST passes `PUBLIC_API_RULE_VISIBILITY`, the MCP evaluator tools pass trace only.
- The tRPC rule router and the tRPC evaluator list, bulk delete, and `update` opt into `session_transcript` rules behind the session evals gate (`canViewSessionEvals`), so session-only evaluators count as active.
- `session_transcript` rules are hidden unless a caller sets `includeSessionTranscriptRules`; the public REST API and MCP do (`PUBLIC_API_RULE_VISIBILITY`) and name them `target: "session"`. Public REST creates them behind the session evals gate (`assertSessionEvalsAvailable`, `403`); reads, updates, and deletes need no gate. MCP can only read and delete them; its other rule writes return 400 (`assertRuleChangeableViaPublicApi`).
- Never expose `trace_transcript` or `session_transcript` in public API or MCP responses, errors, or docs. Public names are "trace" and "session" for the target and `threads` for the mapping source.

Traces captured during the eval executions in the past only captured `job_configuration_id`.
Only new runs capture `evaluator_id` and `evaluation_rule_id`.

## Testing

- Do not write tautological React client tests or tests that assert pixel positioning.
- Only add component tests when they enforce meaningful behavior.
