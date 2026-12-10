# mcp-bench

Benchmarks coding agents answering questions about seeded Langfuse data through the Langfuse MCP server. [Harbor](https://harborframework.com) runs and grades the trials inside Docker, so you need only Docker and Node.

## Getting started

```bash
pnpm install
pnpm --filter @repo/mcp-bench run up           # Langfuse on :3100 (seeded), Harbor viewer on :8080
pnpm --filter @repo/mcp-bench run bench:check  # one trial with a dummy agent, no model key needed
ANTHROPIC_API_KEY=... pnpm --filter @repo/mcp-bench run bench
pnpm --filter @repo/mcp-bench run report -- <job>
```

Watch the trials at http://localhost:8080 while they run. Log in to Langfuse at http://localhost:3100 as `demo@langfuse.com` / `password`.

## Advanced usage

### Commands

All commands are `pnpm --filter @repo/mcp-bench run <command>`, with flags after `--` (`pnpm up` without `run` is pnpm's own update command). `run up -- --help` lists every flag.

| Command                                  | What it does                                                                                                        |
| ---------------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| `up`                                     | Start Langfuse and the viewer, make sure the tiny tier is seeded                                                    |
| `up -- --build`                          | The same with web and worker built from this checkout, to test unreleased MCP changes                               |
| `up -- --image-tag <tag>`                | A specific released version (default `4`)                                                                           |
| `up -- --fresh`                          | Delete the stack's data first                                                                                       |
| `down`                                   | Stop everything (`-- --volumes` also deletes the data)                                                              |
| `seed -- [<experiment>...] --tier small` | Seed more tiers of the given experiments (default: all), one project each (repeat `--tier`)                         |
| `bench -- <experiment>`                  | Every question of the experiment with Claude Code, 3 samples each; the name may be left out while there is only one |
| `bench:compare`                          | Claude Code against Codex on the same tasks, in one job (`claude-vs-codex.yaml`)                                    |
| `bench -- <experiment> --job codex`      | Another job config from `harbor/jobs/`; repeat `--job` to run several                                               |
| `bench -- <experiment> --question <id>`  | Only some questions; also `--samples`, `--concurrency`, `--tier`                                                    |
| `bench:check`                            | One question with Harbor's `nop` agent, to check the pipeline                                                       |
| `report -- <job>`                        | Accuracy, cost, time and MCP calls per agent and model, and per question                                            |
| `report -- <job> --base <job>`           | Compare two jobs; exits 1 if accuracy drops or cost per correct answer rises >15%                                   |

### Agents, models and versions

Each file in `harbor/jobs/` is one agent setup: the model, the agent CLI version, the allowed tools and the samples per question. Copy one to compare another model or version. Claude Code may use only the `mcp__langfuse` tools; Codex runs with shell, web search and other built-ins off. Model credentials (`ANTHROPIC_API_KEY`, `OPENAI_API_KEY`, …) are passed to Harbor from your shell.

To run Claude Code on your Claude subscription instead of an API key, create a token with `claude setup-token` and run `CLAUDE_CODE_OAUTH_TOKEN=... run bench` (add `CLAUDE_FORCE_OAUTH=1` if `ANTHROPIC_API_KEY` is also set).

### How a run works

1. `bench` turns each question into a Harbor task from `harbor/task/` under `build/tasks/<experiment>-<tier>-<run>/`, and builds `mcp-bench/runtime:local` (the verifier) and `mcp-bench/harbor:local` (Harbor and the Langfuse plugin, pinned in `docker/harbor.Dockerfile`).
2. It uses the tier's seeded project (see below), seeding it first if it is missing.
3. In each trial, the agent's only MCP server is the target's MCP endpoint with the seeded project's keys. Against the local stack, the agent container joins the stack's network (`harbor/stack-network.compose.yaml`); a remote target is reached over the internet. Nothing blocks tools that write, and every trial reads the same project: if a run changes its data, `seed` replaces it.
4. The agent answers with one fenced JSON block. A separate verifier container reads the final message from the agent's logs and grades it against `tests/expected.json`. `reward.json` holds `correct`, `answer_parsed` and `mcp_calls` (tool calls in the agent's trajectory).

Results land in `jobs/<job>/`, which `report` and the viewer read. Each job is also a dataset run per agent and model in the `mcp-bench-telemetry` project, tagged with a hash of the MCP tool list, and `bench` prints a link to the job's traces there. There a run is a user (the job name) and each question a session (`<job>/<question>`), in the `mcp-bench` environment, through the plugin wrapper in `harbor/plugin/` (`--no-telemetry` turns it off).

### Seeded projects

Each experiment has one Langfuse project per tier, named `<dataProject>-<tier>`, for example `mcp-bench-tau2-support-tiny` and `mcp-bench-tau2-support-small`. Several tiers live side by side: `up` makes sure tiny is there (`--tier` repeatable), `seed -- --tier small --tier medium` adds more, and `bench -- --tier small` seeds the project first if it is missing. The project's metadata records the experiment version and seed anchor, so every run against it asks about the same time window. A project that no longer matches (new experiment version, missing or changed data) is replaced by a freshly seeded one. You can browse these projects too; bench only reads them.

### The local stack

`up` runs the repository's `docker-compose.yml` with `docker/compose.yml` on top, as its own compose project with its own volumes and only web published, so it runs next to a dev stack. Headless init creates the login and the telemetry project; a local test licence enables the admin API, which creates the organization API key that creates every other project. Keys are kept in `.mcp-bench/targets/local.env`. `--build` adds `docker/compose.build.yml`.

### Other targets

`seed` and `bench` take `--target <name>`, which reads `.mcp-bench/targets/<name>.env` for another Langfuse instance, such as Langfuse Cloud, with an organization API key (format in `src/target.ts`). It needs no local stack: leave `LANGFUSE_INTERNAL_HOST` unset. Flags after a second `--` go to `harbor run` unchanged, e.g. `bench -- --job codex -- --max-retries 1`.

### Adding an experiment

Create `experiments/<id>/experiment.ts` default-exporting an `Experiment` (`src/experiment/types.ts`): how to load and select the source data, how to map it to spans and scores, and its questions. Set `dataProject` to the base name of its seeded projects, and bump `version` whenever answers could change.
