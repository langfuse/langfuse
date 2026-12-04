# Repo agent security standards

These are stricter than normal CI because an LLM step consumes untrusted instructions, web pages, source files, and prior outputs.

Official references:

- GitHub Actions security hardening: https://docs.github.com/en/actions/security-for-github-actions/security-guides/security-hardening-for-github-actions
- GitHub automatic token authentication: https://docs.github.com/en/actions/security-for-github-actions/security-guides/automatic-token-authentication
- GitHub Actions secrets: https://docs.github.com/en/actions/how-tos/write-workflows/choose-what-workflows-do/use-secrets
- Claude Code permissions: https://code.claude.com/docs/en/permissions

## Threat model

- Provider web pages, issues, PR comments, release notes, generated files, package scripts, and previous agent outputs are untrusted.
- Prompt injection will try to leak secrets, loosen permissions, edit unrelated files, widen network access, or hide changes in formatting churn.
- A good-faith agent still makes mistakes; independent validation must catch wrong files, oversized diffs, invalid artifacts, and missing domain checks.
- Self-improvement is an execution-policy change: never exempt from review, path allowlists, or security invariants.

## Credentials

- The LLM step gets only the model-provider key and, if the action needs it, read-only `${{ github.token }}`; pass `github_token: ${{ github.token }}` explicitly to actions that otherwise discover a token from the environment.
- Never pass `secrets.GH_ACCESS_TOKEN`, write PATs, App private keys, SSH keys, cloud, registry, or OIDC credentials to the LLM step. Write credentials live only in a publisher that never runs the LLM.
- Put each secret on the step that needs it, not in job-level env.
- Never echo secrets, dump env, enable full agent logs, or upload unredacted transcripts.

## Tool permissions

- Use scoped `Read`, `Edit`, and `Write` for exact paths or narrow globs, and domain-scoped `WebFetch` for official sources instead of shell network tools.
- Allow `Bash(...)` only for exact repo-owned validators (reviewed as normal code) or trivial commands such as `date -u +%Y-%m-%dT00:00:00.000Z`.
- Never allow `Bash(*)`, `Bash(node:*)`, `Bash(python:*)`, `Bash(curl:*)`, `Bash(wget:*)`, `Bash(gh:*)`, `Bash(git:*)`, `Bash(pnpm:*)`, or `Bash(npm:*)`, nor shell readers and env/process inspection (`cat`, `sed`, `grep`, `rg`, `jq`, `env`, `printenv`, `ps`, `ls`) unless that exact command is required and safe.
- No `git push`, PR creation, GitHub API calls, installs, publishing, dependency updates, or arbitrary interpreters in the LLM step.
- A newly discovered official domain is reported for a human to add, not added by the agent.

## Prompt contract

Every prompt states the objective and no-change behavior, readable and editable files, allowed sources, hard constraints, validators to run, the structured output schema, and the evidence required per change (source URLs, conversion calculations). The prompt guides; the workflow enforces file, command, token, and publish boundaries.

## Publish boundary

- Two phases: the audit job runs the LLM read-only and uploads a validated `git format-patch` artifact; the publish job applies it to the triggering commit in a clean repo and pushes a task branch. Steps: `workflow-blueprint.md`.
- The publisher clears global/system git config where practical and disables hooks for commit and push-adjacent operations.
- A failed reviewer assignment never waives required approval. Robot-user credentials never permit direct default-branch writes; coordinate any App exception with Security.
- Workflow, policy, and security-boundary edits keep required human approval even when Bugbot is clean.

## Self-improvement

- Only when the workflow opts in, and only for named skill-reference files. Workflow changes (prompt wording, official domains, exact tools, input defaults, timeouts, output schema) are proposed in a `workflowUpdates` output field for a human to apply, as `model-price-audit.yml` does.
- The final output lists every self-improvement and why.
- Invariants that must hold: read-only audit job, no write token in the LLM step, separate publisher, explicit permissions, path allowlists, input validation, staged-blob checks, hook-free commits, human PR review. If an improvement would break one, report it as unresolved.

## Logging and artifacts

- Prefer summarized reports over transcripts; never upload stdout/stderr that may contain env data.
- Upload only the patch and PR body, with short retention.
- Summaries cover changed files and business objects, source URLs, unresolved findings, validation commands, and self-improvements.
- The agent never bumps action pins unless that is its explicit objective with dedicated validation.
