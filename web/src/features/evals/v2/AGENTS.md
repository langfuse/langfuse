# Evaluators v2

- v2 replaces `eval_templates` and `job_configurations` with evaluators, rules (the old job configuration), and rule assignments (n:m between them).
- Older eval traces carry only `job_configuration_id`; only newer runs also carry `evaluator_id` and `evaluation_rule_id`.
- FACET evaluators are internal: exclude them from user-facing evaluator and rule queries.
- Evaluation-rule reads go through `visibleRuleWhere` in `server/rules/ruleRepository.ts`, which hides FACET-assigned rules and, unless the caller opts in, trace transcript rules.
- `trace_transcript` rules never reach the public API or MCP. Only the tRPC rule router may set `includeTraceTranscriptRules`, and only behind the trace transcript evals gate.
