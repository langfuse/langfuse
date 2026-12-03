---
name: langfuse-codebase-navigator
description: Use when locating code across Langfuse repos, choosing the right repo or skill, or orienting before work that may span the Langfuse GitHub org.
---

# Langfuse codebase navigator

Choose the right repository, code area, and more specific skill before deeper work.

## Workflow

1. Classify the request:
   - Product app, API, ingestion, worker, ClickHouse, model pricing, evals, prompts, datasets, scores, traces: `langfuse/langfuse`.
   - Docs, changelog, blog, marketing pages, cookbook, integration docs: `langfuse/langfuse-docs`.
   - SDK behavior: `langfuse/langfuse-js`, `langfuse/langfuse-python`, `langfuse/langfuse-java`, or the generated clients in `langfuse/langfuse`.
   - Self-hosting: `langfuse/langfuse-k8s`, `langfuse/langfuse-terraform-*`, `langfuse/oss-llmops-stack`, plus docs self-hosting content.
   - Langfuse Cloud infrastructure and ops (private): `langfuse/infrastructure`, `langfuse/analytics`, `langfuse/langfuse-ops`, or `langfuse/platform`.
   - Agent skills: `langfuse/skills`, `langfuse/langfuse-internal-skills`, or repo-local `.agents/skills`.
   - Anything else: [references/repository-map.md](references/repository-map.md).
2. Before editing, check the target repo (or a sibling internal-skills checkout) for a more specific skill and follow it.
3. Search sibling checkouts in the parent directory first (`LANGFUSE_PARENT="$(dirname "$(git rev-parse --show-toplevel)")"`). Clone a missing repo next to them with `gh repo clone langfuse/<repo> "$LANGFUSE_PARENT/<repo>"`. Use `gh search code "<query> org:langfuse"` only for repos you cannot clone or to confirm the default branch.

## Skills outside this repo

- Public Langfuse usage, docs lookup, API access, instrumentation, prompt migration, SDK upgrade, trace analysis, or CLI work: the public `langfuse` skill in `langfuse/skills`.
- Support, support review, PR funnel, social copy, meeting notes, Plain search, blog writing, or unslop work: `langfuse/langfuse-internal-skills` when available.

## Routing output

When asked "where is this?" or "which skill or repo should I use?", answer with:

- `Route`: repo(s) and why.
- `Open first`: exact skill path or code folder.
- `Search next`: one or two concrete `rg` or `gh` commands.
- `Caveat`: only when the route depends on sparse private-repo metadata or a changing repo list.

If several routes are plausible and acting in the wrong repo would be risky, ask one concise question. Otherwise pick the most likely route and keep moving.
