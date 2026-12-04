# Langfuse repository and skill map

For the live repo list run `gh repo list langfuse --limit 1000 --json name,description,isPrivate,isArchived`; this map only records routing that descriptions do not show.

## Core routes

| Need | Start here | Then check |
| --- | --- | --- |
| Product UI, API, tRPC, auth, billing, prompts, datasets, evals, traces, scores, models | `langfuse/langfuse` | `web/src/features/**`, `packages/shared/src/**` |
| Ingestion, queues, exports, retention, eval runners, background jobs | `langfuse/langfuse` | `worker/src/**`, `packages/shared/src/server/**` |
| Public API schema and generated clients | `langfuse/langfuse` | `fern/apis/**` |
| MCP server | `langfuse/langfuse` (`web/src/features/mcp`) | The archived `mcp-server-langfuse` is the deprecated predecessor; `mcp-reference` is the docs site for MCP servers |
| Docs, changelog, blog, handbook, cookbook, integrations, website | `langfuse/langfuse-docs` | `content/**`, `cookbook/**`, `components-mdx/**`; its skills are in `.agents/skills/` |
| JS/TS SDK and integrations | `langfuse/langfuse-js` | `packages/*` (client, core, tracing, otel, openai, langchain, browser, vercel-ai-sdk) |
| Python SDK | `langfuse/langfuse-python` | `langfuse/_client`, `langfuse/api` (generated), `tests/**` |
| Java SDK | `langfuse/langfuse-java` | Generated client |
| Coding-agent tracing plugins | `langfuse/<agent>-observability-plugin` (claude, codex, cursor, opencode, harbor, pi) | Plugin source |
| Local SQLite Langfuse for code agents | `langfuse/langfuse-lite` | |
| Cloud infrastructure, Terraform, ClickHouse ops, load tests (private) | `langfuse/infrastructure` | `terraform/environments/**`, `terraform/modules/**`, `clickhouse/**`, `load-tests/**` |
| Self-hosting deployment | `langfuse/langfuse-k8s`, `langfuse/langfuse-terraform-{aws,gcp,azure}` | Helm chart or provider module |
| Terraform provider, CLI, n8n node, experiments GitHub Action | `terraform-provider-langfuse`, `langfuse-cli`, `n8n-nodes-langfuse`, `experiment-action` | |
| Public agent skill for using Langfuse | `langfuse/skills` | `skills/langfuse/SKILL.md` |
| Internal team skills (private) | `langfuse/langfuse-internal-skills` | Top-level skill folders |

## Private repos

Descriptions are sparse; read the README or root files before routing non-obvious work here.

- `analytics`: data pipeline, cost and data marts, analytics scripts.
- `infrastructure`: Langfuse Cloud Terraform, ClickHouse ops, infra scripts, load tests.
- `langfuse-ops`, `platform`, `background-jobs`: private ops and platform code.
- `langfuse-internal-skills`: support triage and weekly review, PR funnel (`langfuse-pr-funnel`), social posts, meeting notes, Plain search, blog writing, unslop.
- `langfuse-ghsa-*`: security advisory remediation. Treat as sensitive.
- `tmp-langfuse-otel-js`: temporary JS SDK v4 / OTel work; check whether it moved to `langfuse-js`.
- `langfuse-playground`, `nofilter`, `task-search-bar`, `202604-offsite-slides`: prototypes and one-offs. Use only when named or search evidence points there.
