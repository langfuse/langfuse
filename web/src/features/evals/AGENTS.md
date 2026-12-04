# Evaluations

- LLM-as-a-judge: the user maps data to prompt variables. Code evaluators: the server stores a fixed mapping (`getCodeEvalVariableMapping`) and the user maps data inside their code.
- Rule filters are limited to what `InMemoryFilterService` can evaluate.
- `job_configuration_id` (legacy) holds the rule id, or the evaluator id for a manual batch run without a rule.
