# tau2-support

Agents answer questions about customer-support conversations stored in Langfuse, using only the
Langfuse MCP server. It exercises observation lookup and filtering, metrics, and score queries.

## Data source

The published result exports of [tau2-bench](https://github.com/sierra-research/tau2-bench)
(MIT licence, © Sierra), pinned to commit `eb922f20204e3ed2e639699c87c6844f294d48e2`,
directory `data/tau2/results/final`. Twelve files are used: four agent models
(claude-3-7-sonnet-20250219, gpt-4.1-2025-04-14, gpt-4.1-mini-2025-04-14, o4-mini-2025-04-16)
× three domains (airline, retail, telecom), each with a gpt-4.1 user simulator and 4 trials per
task. 4,448 conversations in total. Files are downloaded once into `.mcp-bench/cache/` and checked
against the sha256 values in `seed/source.ts`.

Nothing is simulated by the benchmark: every conversation, token count, cost and reward comes
from the export.

## Mapping (`seed/map.ts`)

| tau2                                                              | Langfuse                                                                       |
| ----------------------------------------------------------------- | ------------------------------------------------------------------------------ |
| simulation                                                        | trace `support-conversation`, deterministic id; root observation of type agent |
| domain, models, task id, trial, termination reason, simulation id | trace metadata; tags `[domain, agent model]`                                   |
| (agent model, domain, task)                                       | session `<agent model>/<domain>/task-<task id>`                                |
| full message list                                                 | trace input; final agent message and termination reason as output              |
| agent message with token usage                                    | generation `agent-llm-call` (model, input/output tokens, cost)                 |
| agent tool call + its result                                      | tool observation named after the tool; level ERROR on failure                  |
| `reward_info`                                                     | trace scores `reward`, `db_check`, `action_checks` (mean action reward)        |

Simulated-user turns, and in telecom the user's own device tool calls, only appear in the trace
input. Timestamps keep their relative spacing and are shifted into a window ending at the seed
anchor (default: now minus one day), which is stored in the fixture and reused.

## Tiers (`seed/cohort.ts`)

Conversations are ordered by `sha256("tau2-support/v1:" + id)`: tiny takes the first 200, small
1,000, medium 4,000, full all. Tiers are nested.

## Questions (`questions/`)

16 questions across lookup, filter-count, aggregate, tool-errors, scores, full-text, multi-step and
cross-model. Each computes its expected answer from the raw export, never from Langfuse.
`test/questions.test.ts` checks every answer against a hand-written fixture.
