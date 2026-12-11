# mcp-bench

Benchmarks coding agents (Claude Code, Codex, …) on answering questions about seeded Langfuse data, using only the Langfuse MCP server. [Harbor](https://harborframework.com) runs and grades every trial in Docker, so you need only Docker and Node.

All commands are `pnpm --filter @repo/mcp-bench run <command>`, with flags after `--`. `run up -- --help` lists every flag.

## Choose what to benchmark

### 1. The latest Langfuse OSS release

```bash
pnpm install
pnpm --filter @repo/mcp-bench run up                                                                                    # Langfuse on :3100, seeded; Harbor viewer on :8080
pnpm --filter @repo/mcp-bench run bench                                                                                 # lists experiments and jobs
ANTHROPIC_API_KEY=... pnpm --filter @repo/mcp-bench run bench -- tau2-support --job claude-code                         # Claude Code
OPENAI_API_KEY=... pnpm --filter @repo/mcp-bench run bench -- tau2-support --job codex                                  # Codex
ANTHROPIC_API_KEY=... OPENAI_API_KEY=... pnpm --filter @repo/mcp-bench run bench -- tau2-support --job claude-vs-codex  # both, in one job
```

Each experiment is a set of questions in `experiments/`, and each job is an agent setup in `harbor/jobs/`. `bench` needs one experiment and at least one job; without them it lists the options and runs nothing.

`up` pulls the latest `langfuse/langfuse:4` images. Pin another release with `up -- --image-tag <tag>`.

### 2. Your local checkout

```bash
pnpm --filter @repo/mcp-bench run up -- --build
ANTHROPIC_API_KEY=... pnpm --filter @repo/mcp-bench run bench -- tau2-support --job claude-code
```

`--build` builds web and worker from this checkout, so you can benchmark unreleased MCP changes. Run `up -- --build` again after each change.

### 3. A Langfuse Cloud organization

No local stack is needed, but the organization needs the admin API: a Teams or Enterprise plan on Cloud, or an Enterprise licence when self-hosted. Create an organization API key (Organization settings → API keys) and write `.mcp-bench/targets/cloud.env`:

```bash
LANGFUSE_HOST=https://cloud.langfuse.com   # or https://us.cloud.langfuse.com
MCP_BENCH_ORG_PUBLIC_KEY=pk-lf-...
MCP_BENCH_ORG_SECRET_KEY=sk-lf-...
# Optional: a project that receives one experiment run per bench job
MCP_BENCH_TELEMETRY_PUBLIC_KEY=pk-lf-...
MCP_BENCH_TELEMETRY_SECRET_KEY=sk-lf-...
```

```bash
pnpm --filter @repo/mcp-bench run seed -- --target cloud
ANTHROPIC_API_KEY=... pnpm --filter @repo/mcp-bench run bench -- tau2-support --job claude-code --target cloud   # add --no-telemetry without telemetry keys
```

The bench creates its own projects in that organization (`mcp-bench-<experiment>-<tier>`). Any other Langfuse instance works the same way.

### Halo, the in-app agent

Halo runs inside Langfuse, on the local stack only. `up` turns it on and turns on AI features for the bench organization. Halo's model runs in the stack's worker and uses Anthropic with the same variables Claude Code reads, taken from the shell that runs `up`: `ANTHROPIC_AUTH_TOKEN` (sent as a bearer token) or `ANTHROPIC_API_KEY`, and `ANTHROPIC_BASE_URL` for a custom endpoint. The model is `claude-sonnet-5-5`; `MCP_BENCH_HALO_MODEL` picks another. Run `up` again after changing any of them.

```bash
export ANTHROPIC_API_KEY=... OPENAI_API_KEY=...
pnpm --filter @repo/mcp-bench run up
pnpm --filter @repo/mcp-bench run bench -- tau2-support --job halo                # Halo
pnpm --filter @repo/mcp-bench run bench -- tau2-support --job claude-codex-halo   # all three, in one job
```

Each trial runs [`src/halo/runHalo.ts`](src/halo/runHalo.ts) in the agent container. It signs in as the demo user, starts a Halo run on the seeded project with the task's prompt and waits for the worker, exactly as the UI does. Halo reaches the data through the stack's own MCP endpoint, and its tool approvals are rejected, so it cannot write. The conversation becomes the trial's `trajectory.json`; only Halo's `langfuse_*` tools count as MCP calls. The model runs in the worker, so tokens and cost come from Halo's own trace of each run: the stack writes those to the telemetry project (environment `production`), and the client reads them back into the trajectory's `final_metrics` and the trial result. The job's `model_name` only labels the results, so keep it in sync with `MCP_BENCH_HALO_MODEL`.

To ask Halo one question by hand, on any stack with password sign-in:

```bash
HALO_HOST=http://localhost:3100 HALO_EMAIL=demo@langfuse.com HALO_PASSWORD=password HALO_PROJECT_ID=<project id> \
  pnpm --filter @repo/mcp-bench run halo -- "How many traces are there?"
```

## Reading results

`bench` prints a link to the job's traces and to its experiment comparison in the telemetry project. Watch trials live in the Harbor viewer at http://localhost:8080. On the local stack, log in at http://localhost:3100 as `demo@langfuse.com` / `password`.

```bash
pnpm --filter @repo/mcp-bench run report -- <job>                # accuracy, cost, time, MCP calls
pnpm --filter @repo/mcp-bench run report -- <job> --base <job>   # exits 1 on a regression
```

## How it is set up

```mermaid
flowchart LR
  cli["mcp-bench CLI<br/>(your machine)"]
  subgraph target["Langfuse target: local stack or Cloud"]
    seeded[("seeded project<br/>per experiment and tier")]
    mcp["MCP endpoint<br/>/api/public/mcp"]
    telemetry[("telemetry project")]
  end
  subgraph harbor["Harbor container"]
    agent["agent container<br/>(Claude Code, Codex)"]
    verifier["verifier container"]
  end
  cli -- "1. seed data" --> seeded
  cli -- "2. harbor run" --> harbor
  agent -- "3. MCP tool calls" --> mcp
  mcp --- seeded
  agent -- "4. final answer" --> verifier
  harbor -- "5. traces and experiment runs" --> telemetry
```

1. **Seed.** Each experiment (in `experiments/`) defines its source data, how it maps to traces and scores, and its questions with known answers. `seed`, `up` and `bench` make sure the target has one project per experiment and tier, and reseed it when the experiment version or the data counts no longer match.
2. **Run.** `bench` turns every question into a Harbor task and starts Harbor in a container. Each job config in `harbor/jobs/` is one agent setup: the agent, the model, the allowed tools and the samples per question.
3. **Answer.** Each trial runs the agent in its own container. Its only MCP server is the target's MCP endpoint, with a key for the seeded project. On the local stack, the agent joins the stack's Docker network; a remote target is reached over the internet.
4. **Grade.** A separate verifier container reads the agent's final JSON answer and grades it against the expected answer. Each trial's `reward.json` holds `correct`, `answer_parsed` and `mcp_calls`.
5. **Report.** Results land in `jobs/<job>/`. With telemetry on, a Langfuse plugin also records each trial as a trace and each agent and model as an experiment run in the telemetry project.

## Commands

| Command | What it does |
| --- | --- |
| `up` | Start the local stack and the viewer, and seed the tiny tier (`--build`, `--image-tag <tag>`, `--fresh`, `--tier`) |
| `down` | Stop everything (`-- --volumes` also deletes the data) |
| `seed -- [<experiment>...]` | Seed projects for the given experiments (default: all); `--tier small` (repeatable), `--target` |
| `bench -- <experiment> --job <name>` | Run every question of the experiment with the job's agents; `--job` is repeatable. Without an experiment or a job, it lists the options. Also `--question <id>`, `--samples`, `--concurrency`, `--tier`, `--target`, `--no-telemetry` |
| `bench:check` | One question with Harbor's `nop` agent, to check the pipeline |
| `report -- <job>` | Summarize a job; `--base <job>` compares two and exits 1 on a regression |
| `halo -- "<question>"` | Ask Halo one question (`HALO_*` env, see above) |

Flags after a second `--` go to `harbor run` unchanged, e.g. `bench -- tau2-support --job codex -- --max-retries 1`. Tiers are `tiny`, `small`, `medium` and `full`.

## Agents and credentials

Model keys (`ANTHROPIC_API_KEY`, `OPENAI_API_KEY`, …) are passed from your shell to the agents. To use a Claude subscription instead, create a token with `claude setup-token` and set `CLAUDE_CODE_OAUTH_TOKEN` (plus `CLAUDE_FORCE_OAUTH=1` if `ANTHROPIC_API_KEY` is also set). Claude Code may use only the Langfuse MCP tools; Codex runs with shell, web search and other built-ins off. Nothing blocks MCP tools that write. If a run adds or removes seeded data, the next `seed` or `bench` notices the changed counts and reseeds the project.

## Adding an experiment

Create `experiments/<id>/experiment.ts` that default-exports an `Experiment` (`src/experiment/types.ts`): how to load the source data, how to map it to spans and scores, and its questions. Set `dataProject` to the base name of its projects, and bump `version` whenever answers could change.
