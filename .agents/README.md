# Shared agent setup

`.agents/` is the tool-neutral source of truth for agent guidance and configuration. Put durable shared guidance here, never only in `.claude/`, `.codex/`, `.cursor/`, or `.vscode/`.

## How `.agents/` maps to provider folders

- Instructions: root `AGENTS.md` is a committed symlink to `.agents/AGENTS.md`, and folder guides are `AGENTS.md` files in the directories they describe. Harnesses read them directly, so a fresh clone has its instructions before install and a new folder guide needs no generated companion file.
- Skills: `pnpm run agents:sync` projects `.agents/skills/` into `.claude/skills/`.
- Config: `scripts/agents/sync-agent-shims.mjs` reads `.agents/config.json` and writes `.claude/settings.json`, `.cursor/mcp.json`, `.vscode/mcp.json`, `.mcp.json`, `.codex/config.toml`, and `.codex/environments/environment.toml`. These are gitignored local artifacts; never edit them by hand.
- Exceptions: `.cursor/environment.json` is generated but committed, because Cursor reads it before it can run the install script. `.cursor/Dockerfile` is a committed, intentionally Cursor-specific runtime definition.

## Editing `config.json`

- `shared` holds the bootstrap script and default dev command, `mcpServers` the project MCP servers (`"transport": "stdio"` with `command`, `args`, `env`, or `"http"` with `url`, `headers`), and `claude`, `codex`, and `cursor` the tool-specific inputs.
- Add tool-specific fields only when a supported tool's discovery file needs them; keep the shared config minimal and neutral.

## Validation

`postinstall` runs the sync and `--check` (generated files and symlinks). The lint job runs `pnpm run agents:check`, which adds `--check-paths`: broken file paths cited in an `AGENTS.md`, misplaced instruction files, and any guidance size budgets in `config.json`. Path validation stays out of `postinstall` so a documentation typo cannot break `pnpm install`. Regression tests: `node --test scripts/agents/sync-agent-shims.test.mjs`.

## Next.js runtime diagnostics

With `pnpm run dev:web` running, use `next-devtools`: `nextjs_index` finds the server; `nextjs_call` reads errors, routes, and logs. Use `compile_route` for compilation checks and Playwright for browser interaction.

## Claude Code

Claude Code requires [2.1.277 or later](https://github.com/anthropics/claude-code/releases/tag/v2.1.277) with **Project instructions** set to the default `claude-md-or-agents-md` mode, which that release does not support on Bedrock, Vertex, or Foundry. A project-local `CLAUDE.md`, `.claude/CLAUDE.md`, or `CLAUDE.local.md` can disable the fallback; remove it or choose the mode that loads both formats. See the [instruction loader documentation](https://github.com/anthropics/claude-code/blob/main/mods/agents-md/README.md).

Root [`REVIEW.md`](../REVIEW.md) holds the review rules. Claude's hosted reviewer loads it automatically; request it explicitly for local `/code-review` runs.

## Cursor Cloud

Environment builds run `scripts/agents/setup-cursor-cloud.sh` (the shared setup plus Playwright system dependencies). Each agent run starts the source stack with `scripts/agents/start-cursor-cloud.sh`, whose header explains why the workspace `.env` stays out of Compose. The default Cursor VM is accepted only after three successful starts without OOMs or restart loops; otherwise use a larger Enterprise resource profile.

### Cursor team tools

Repository files cannot publish or authenticate Cursor Team Marketplace MCPs. A team admin configures them under **Dashboard > Integrations & MCP**, using HTTP/OAuth where available so credentials stay outside the agent VM.

| Tool group | Cursor distribution | Default policy |
| --- | --- | --- |
| GitHub | Cursor GitHub App | Enabled for same-repo task branches, reviewable PRs, CI, and preview status; merge approval follows the Git workflow |
| Langfuse Docs | Shared HTTP MCP | Enabled, read-only |
| Linear | Shared OAuth MCP | Enabled; read/search tools only. Cloud cannot complete the OAuth prompt, so maintainers add a personal `LINEAR_API_KEY` secret at https://cursor.com/dashboard/cloud-agents and start a new run. |
| Datadog EU and US | Team Marketplace MCPs | Enabled; logs, metrics, traces, dashboards, and monitor reads only |
| Metabase | Team Marketplace MCP | Enabled; metadata and query reads only |
| Pylon | Team Marketplace MCP | Enabled; issue/thread/customer reads only |
| incident.io | Team Marketplace MCP | Enabled; incident, alert, and follow-up reads only |
| ClickHouse Cloud | Team Marketplace MCP | Enabled; organization, service, query, and status reads only |
| Circleback | Team Marketplace MCP | Enabled; meeting, transcript, calendar, email, and action-item reads only |
| Slack | Cursor Marketplace integration | Enabled; search/history/channel reads only |
| Google Drive | Cursor Marketplace integration | Enabled; file search, metadata, export, and content reads only |
| PostHog | Cursor Marketplace integration | Enabled; analytics, schema, query, and insight reads only |
| Browser automation | Cursor computer use in Cloud; Playwright MCP locally | Enabled; never reuse a developer's local authenticated browser session |

Do not approve create, save, update, delete, comment, reply, send, resolve, archive, acknowledge, execute-DDL, or settings-management tools. Review each server's discovered tool list whenever its MCP version changes; naming heuristics do not replace an explicit allowlist. Production or support data must not be copied into public preview accounts or Cursor PR artifacts.

Use `Default + allowlist` network mode: the package and container registries used by the Dockerfile and Compose stack, GitHub, Langfuse preview hosts, and `cloud-agent-artifacts.s3.us-east-1.amazonaws.com` when PR artifacts are enabled. Do not grant Cursor AWS/EKS credentials for preview wakeups; preview QA runs Mon-Fri 08:00-24:00 Europe/Berlin.

## Shared skills

Use skills for durable, reusable guidance (backend patterns, provider maintenance workflows, repeated review checklists), not one-off task notes or tool runtime configuration. Create or edit them with `skills/skill-creator/SKILL.md`.
