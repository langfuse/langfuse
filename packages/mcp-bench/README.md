# mcp-bench

Benchmarks coding agents (Claude Code, Codex) answering questions about seeded Langfuse data
through the Langfuse MCP server, and records accuracy, cost, tokens, MCP calls and wall time.

It talks to Langfuse only through public surfaces: OTLP ingestion, the public REST API, the MCP
endpoint and the Langfuse TypeScript SDK. It imports nothing from `web`, `worker` or
`@langfuse/shared`.

## Quick start

```bash
pnpm install
pnpm --filter @repo/mcp-bench run up        # Langfuse on http://localhost:3100, projects created, tiny tier seeded
pnpm --filter @repo/mcp-bench run doctor
ANTHROPIC_API_KEY=... pnpm --filter @repo/mcp-bench run run:claude -- --tier tiny
```

Log in at http://localhost:3100 with the repository's usual dev login, `demo@langfuse.com` /
`password` (org "Seed Org").

Always use `pnpm ... run <script>`: `pnpm up` without `run` is pnpm's own `update` command.
Extra flags go after `--`, for example `run seed -- --tier small` or `run run:smoke -- --agent codex`.

`--runner host` uses the agent CLIs installed and logged in on this machine instead of the bench
container (which needs `ANTHROPIC_API_KEY` or `OPENAI_API_KEY`), e.g.
`pnpm --filter @repo/mcp-bench run run:smoke -- --runner host`.

## Scripts

| Script                     | What it does                                                                                                                                   |
| -------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| `up`                       | Start `stack/compose.yml` (demo login and project, telemetry project) and seed every experiment's tiny tier; `-- --no-seed`, `-- --tier small` |
| `down`                     | Stop the stack (`-- --volumes` also deletes its data, keys and seed fixtures)                                                                  |
| `reset`                    | Delete the stack's data, then the same as `up`: from nothing to ready                                                                          |
| `status`                   | Target, health, seeded tier and live counts per experiment                                                                                     |
| `doctor`                   | Check keys, seed vs live data, MCP `tools/list`, agent CLIs                                                                                    |
| `seed` / `seed:medium`     | Seed the tiny / medium tier into the experiment's data project, creating it if needed                                                          |
| `run:claude` / `run:codex` | Run all questions with Claude Code / Codex (3 repeats)                                                                                         |
| `run:smoke`                | One question, one repeat (Claude Code unless `-- --agent codex`)                                                                               |
| `report -- <run>`          | Rebuild and print a run's summary                                                                                                              |
| `compare -- <base> <head>` | Markdown delta table; exits 1 if accuracy drops or cost per correct rises more than 15%                                                        |
| `test` / `typecheck`       | Unit tests / TypeScript                                                                                                                        |
| `cli -- <command>`         | The CLI with every command and flag (`cli -- help`)                                                                                            |

`up -- --langfuse build` builds web and worker from this checkout instead of using released images.

## How it works

- **Projects.** One Langfuse instance. `up` sets up the repository's local-dev defaults: user
  `demo@langfuse.com` / `password`, org "Seed Org" (`seed-org-id`) and project `llm-app` with keys
  `pk-lf-1234567890` / `sk-lf-1234567890`. The `mcp-bench-telemetry` project in the same org holds
  the benchmark runs. Each experiment names its data project in `experiment.ts` (`dataProject`,
  e.g. `mcp-bench-tau2-support`); it holds only seeded data that agents read via MCP.
- **Targets.** `local` is written by `up` to `.mcp-bench/targets/local.env`. Other instances are
  hand-written `.mcp-bench/targets/<name>.env` files (see `src/config/targets.ts`) and selected
  with `--target <name>`. `up` creates the telemetry project and `seed` creates a missing data
  project. With an organization API key in the target file (`MCP_BENCH_ORG_PUBLIC_KEY` /
  `MCP_BENCH_ORG_SECRET_KEY`), both go through the public API. Without one, `local` falls back to
  headless init, which restarts langfuse-web once per new project; on other targets, create the
  project yourself and add its keys as `MCP_BENCH_PROJECT_<NAME>_PUBLIC_KEY` / `_SECRET_KEY`.
  `doctor` shows which mode is active.
- **Enterprise licence (optional).** Put `LANGFUSE_EE_LICENSE_KEY` in your shell or in the
  gitignored `.mcp-bench/.env` (template: `.env.example`), then run `up`. The stack passes it to web
  and worker, sets a generated `ADMIN_API_KEY` (kept in `local.env`), and `up` creates the
  organization API key through `/api/admin/organizations/seed-org-id/apiKeys`. The admin and
  organization APIs need the licence; without it the restart fallback above is used.
- **Seeding.** Spans go to `/api/public/otel/v1/traces` with explicit timestamps and
  deterministic ids, scores to `/api/public/scores`. The seed then polls `/api/public/v2/metrics`
  until trace, observation and score counts match, and writes
  `.mcp-bench/fixtures/<target>/<experiment>/fixture.json`. `run` refuses to start when the live
  project no longer matches it.
- **Runs.** One fresh agent session per question and repeat (default 3), MCP only: Claude Code
  with `--strict-mcp-config` and no built-in tools, Codex with user config ignored, a read-only
  sandbox and its shell, web search and other built-ins disabled. Defaults: `claude-sonnet-5-5`
  and `gpt-6.2-sol`, no reasoning-effort flag; override with `--model`. The agent must end with
  one fenced JSON block, which is validated and graded (exact, 1% relative tolerance, or set
  match). Timeout 10 minutes, max 40 turns.
- **Telemetry.** Each run is a dataset run of `mcp-bench/<experiment>/v<N>` in the telemetry
  project: one `mcp-bench.attempt` trace per attempt (session = run id) with a generation per model
  turn, a tool observation per MCP call, and scores `correct`, `outcome`, `cost_usd`,
  `mcp_calls`, `mcp_bytes`, `turns`, `duration_s`. Every trace and the dataset run carry the
  metadata key `mcp_bench_run_id` = run id; `run` prints the run id and a link to the filtered
  traces table at start and end, and writes both to `run.json` and `summary.md`.
  `--no-telemetry` turns it off.
- **Results.** `.mcp-bench/results/<timestamp>_<experiment>_<agent>_<tier>/` holds `run.json`,
  `attempts.jsonl`, `summary.json`, `summary.md` and raw `transcripts/`. `--resume <run>`
  continues an interrupted run.

## Adding an experiment

Create `experiments/<id>/experiment.ts` default-exporting an `Experiment` (`src/experiment/types.ts`):
how to load and select the source data, how to map it to spans and scores, and its questions.
Set `dataProject` to its project name; `seed` creates that project. Bump `version` whenever answers could change.
