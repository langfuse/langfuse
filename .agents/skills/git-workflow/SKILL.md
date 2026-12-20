---
name: git-workflow
description: |
  Langfuse repo Git, GitHub, commit, branch, pull request, issue search,
  release, and production-promotion workflow. Use when staging, committing,
  pushing, opening PRs, choosing a branch name, handling Claude,
  Greptile, or Codex review comments, searching GitHub issues, or changing
  release/promotion behavior.
---

# Git Workflow

Use this skill for repo-specific Git, GitHub, pull request, and release
operations.

## Protected branches and approvals

Read [protected branches and PR approval](references/protected-branches.md) before pushing, assessing merge readiness, changing automation, or releasing. It is the shared organization policy for default-branch PRs, latest-commit Bugbot review and approver-bot approval, required human reviews, scoped App exceptions, and human emergency escalation. Keep detailed policy there rather than duplicating it in other skills.

## Safety

- Inspect `git status` before staging or committing.
- Do not stage unrelated working-tree changes.
- Do not revert unrelated working-tree changes.
- Do not use destructive commands such as `git reset --hard` or
  `git checkout --` unless explicitly requested.
- Keep commits focused and atomic.
- Never add secrets or credentials to the repo.

## Commits and Pull Requests

- Commit messages and PR titles must follow Conventional Commits:
  `type(scope): description` or `type: description`.
- Use `feat` for new features and `fix` for bug fixes.
- Use a scope when it clarifies the affected area, for example
  `fix(api): handle missing trace id`.
- Mark breaking changes with `!` in the type/scope or a `BREAKING CHANGE:`
  footer.
- PR titles are validated by `.github/workflows/validate-pr-title.yml`.
- In PR descriptions, list impacted packages and executed verification
  commands.
- Attribute work to the agent/tool that performed it. Use only a known, configured co-author identity; do not copy another agent's trailer or invent a model version or email address.
- Keep internal ticket ids and Linear URLs out of commit messages, PR titles,
  and PR descriptions — this repo is public, and a squash merge puts the PR
  title into `main`'s permanent history. Describe the change on its own terms
  and carry the identifier in the branch name instead.

## Branch names

- Reuse a branch name supplied by an issue or the task when one is already available. Otherwise choose a descriptive task branch, for example `codex/fix-score-tooltip`; do not query Linear just to create a branch.
- Cursor agents must not use a `cursor/` prefix, even if a Cursor Cloud prompt asks for one.

## GitHub

- Use `gh search issues` for GitHub issue search.
- Prefer non-interactive Git and GitHub commands where possible.
- Keep PRs narrow enough to review without unrelated refactors.
- Prefer independently mergeable slices when work can be separated cleanly. Use a dependent PR stack only when appropriate for the task; do not split a cohesive feature just to work around review-thread limits. Keep feedback and fixes on the PR that owns the change.
- Open PRs as reviewable, not as drafts, unless a human asks for a draft.
- Cursor agents apply the GitHub `cursor` label after opening a PR; see
  `cursor-agents-workflow`. Do not leave that tag for a human.
- Do not post unsolicited status or proof-of-work comments as the human author. Review requests and requested replies follow the accepted PR loop and use only an authorized identity. Cursor agents that comment as Cursor leave proof of user-visible work and what to doubt in review; see `cursor-agents-workflow`. Other tools put proof in the PR body and skip that extra comment.
- Follow [PR follow-up and completion](references/protected-branches.md#pr-follow-up-and-completion) for the cloud or interactive review loop, trusted feedback, fresh review requests, thread resolution, and the current-head handoff.

## Release

- `pnpm run release` runs `release.sh`, which runs local preflight checks (`release-preflight.sh`: allowed branch `main` or `v3`, clean working tree, synced with `origin`, and interactive confirmation of unpromoted Postgres/ClickHouse migrations on `main`) and dispatches `cut-release.yml` to run `release-it` in CI.
- For a real `main` release, wait for both FIPS jobs on the unpublished versioned commit before requesting `oss-release` approval. If `main` advances, pull and run `pnpm run release` again. The new candidate must pass its own tests. The hourly `fips.yml` check and manual runs are independent of release approval.
- `main` is the current line and the only branch that ships to Langfuse
  Cloud. `v3` is the OSS maintenance line: a release from it produces a tag,
  GitHub release, and Docker images, but never a Cloud deploy.
- On any `vX.Y.Z` tag push, `release.yml` promotes `main`
  to `production` only if the tagged commit is an ancestor of `main`;
  maintenance-branch tags skip promotion. The production migration
  confirmation in the release preflight likewise only runs for `main`.
- Promote `main` to `production` without a release via
  `promote-main-to-production.yml` or
  `pnpm run release:cloud` (both main-only).
- The latest-release markers track the current major line: `pipeline.yml` gates the Docker `latest` tag on `refs/tags/v4`, and `cut-release.yml` passes `--latest=false` to `gh release create` on non-`main` branches and prereleases so maintenance branches never claim the Docker `latest` tag or the GitHub "Latest release" badge. At the next major GA (v5), move the Docker `latest` gate in `pipeline.yml` to `refs/tags/v5` on `main` and disable it on the `v4` maintenance branch.
- The ECS deployment workflow includes `ai-gateway` only for staging: pushes
  to `main` and manual staging deployments. Its image builds from `ai-gateway/`
  with `BUILD_ID` set to the commit SHA; production deployments exclude it.
- Do not change release/versioning flow without updating this skill and the
  impacted package guides.
