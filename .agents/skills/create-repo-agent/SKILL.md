---
name: create-repo-agent
description: Use when designing, building, reviewing, or hardening an LLM-powered GitHub Actions agent in a Langfuse repo, including prompts, tool allowlists, tokens, untrusted input, and agent-created PRs.
---

# Create repo agent

Repo agents run unattended, so the model never gets broad write credentials, arbitrary shell, or uncontrolled network access. Default architecture: a read-only audit job that produces a validated patch artifact, plus a separate publisher job that owns GitHub writes. `.github/workflows/model-price-audit.yml` is the reference implementation for claude-code-action agents.

gh-aw agents (`.github/workflows/<name>.md`, compiled by `gh aw compile` into `<name>.lock.yml`, which is never hand-edited) are a separate pattern: GitHub writes go through `safe-outputs`, with `create-pull-request.allowed-files` as the path allowlist. The threat model and non-negotiables below apply to both.

Also use the domain skill for the files the agent maintains (a pricing agent also uses `add-model-price`).

## Required reading

1. `references/security-standards.md`, for every repo-agent task.
2. `references/workflow-blueprint.md`, when implementing or changing a workflow.
3. `references/review-checklist.md`, before final review or PR publication.
4. [Protected branches and PR approval](../git-workflow/references/protected-branches.md), for publishing identities, merge gates, and human review of sensitive paths.

## Workflow

1. Define the objective, allowed files, external sources, no-change behavior, and PR ownership.
2. Choose the least-capable runtime: a scheduled or manual Action with a read-only checkout and no write credentials in the LLM step.
3. Write the prompt with explicit edit surfaces, hard constraints, source-evidence requirements, and structured output.
4. Give the agent only scoped file tools, domain-scoped fetch, and exact validator commands.
5. Validate the diff independently of the agent (untracked files, path allowlist, `git diff --check`, line cap, domain validators).
6. Publish from a separate job after validation, with a scoped credential only for task-branch push and PR create/update.
7. Limit self-improvement to named skill-reference files; workflow changes are proposed in structured output for a human to apply.

## Non-negotiables

- Never expose a write-capable GitHub token, PAT, App token, OIDC token, SSH key, cloud credential, or package-publishing token to the LLM step.
- Never rely on the prompt as the only security boundary; enforce file, command, and publish limits outside the agent.
- Never stage a directory wholesale or ignore untracked files in diff validation.
- Never grant the LLM arbitrary `Bash`, `curl`, `wget`, `gh`, `git push`, package managers, interpreters, env dumps, or process inspection.
- Never add `id-token: write` unless OIDC is truly needed and its trust relationship is reviewed.
- Self-improvement never bypasses the diff allowlist or human PR review.
