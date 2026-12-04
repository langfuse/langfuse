# Repo agent review checklist

Use before merging any repo-agent workflow, skill, or self-improvement change.

## Block merge if

- The LLM step holds any write-capable or OIDC credential, or has arbitrary shell, interpreters, package managers, `curl`, `wget`, `gh`, `git push`, or broad network access.
- The prompt is the only guardrail for file scope, command scope, or publishing.
- Diff validation ignores untracked files, or a directory is staged instead of a validated file list.
- The publish path can push unallowlisted files, or writes to the default branch without a Security-configured App exception.
- The merge path ignores the [protected-branch approval policy](../../git-workflow/references/protected-branches.md), including latest-commit Bugbot evidence and required human approvals.
- Self-improvement can edit security boundaries, or loosen tools, tokens, permissions, or publish boundaries without a direct, reviewed reason.
- Manual inputs are interpolated before validation, or choice values use YAML boolean-like tokens.
- The agent can change generated files, lockfiles, package-manager config, CI trust settings, or secrets without an explicit task and dedicated review.

## Also check

- The objective is narrow; the no-change path is defined and counts as success; allowed files are exact paths or narrow globs.
- The PR title, branch name, and reviewer behavior are deterministic; existing PRs are updated, not duplicated.
- The prompt names the required skills, demands evidence and calculations, and leaves uncertain findings unchanged.
- The structured output covers summary, changed objects, unresolved findings, validation, and self-improvements, and the job summary renders it; the PR body shows self-improvements.
- Allowlist checks run both before and after staging, and validators run again after the local commit.
- The publisher applies the patch to the triggering base commit, not a mutable workspace. Any intentional force-push targets only the expected task branch.
- The schedule fits provider rate limits, model cost, and reviewer attention; `timeout-minutes`, max turns, and max budget bound runaway loops.
- Dry-run mode exercises the no-change and mock-diff paths without the model or publishing.
- Failures leave enough summary context without exposing secrets.
- The domain validators and targeted tests named by the domain skill pass.
