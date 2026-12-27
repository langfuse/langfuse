---
name: git-workflow
description: |
  Langfuse repo Git, GitHub, commit, branch, pull request, issue search,
  release, and production-promotion workflow. Use when staging, committing,
  pushing, opening PRs, searching GitHub issues, or changing release/promotion
  behavior.
---

# Git Workflow

Use this skill for repo-specific Git, GitHub, pull request, and release
operations.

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

## GitHub

- Use `gh search issues` for GitHub issue search.
- Prefer non-interactive Git and GitHub commands where possible.
- Keep PRs narrow enough to review without unrelated refactors.

## Release

- Run `pnpm run release -- patch` on a clean, up-to-date `v3` branch to cut a
  maintenance patch. Omit the bump to choose it interactively. Append
  `--dry-run` to test the workflow without pushing or publishing.
- `scripts/release.sh` checks the branch (`main` or `v3`) and dispatches
  `cut-release.yml` using the authenticated GitHub CLI. Ask another maintainer
  to approve the run in the `oss-release` environment. The workflow runs
  `release-it` and uses the release GitHub App to push the commit and tag
  together and publish the GitHub release.
- `main` is the current line and the only branch that ships to Langfuse
  Cloud. `v3` is the OSS maintenance line: a release from it produces a tag,
  GitHub release, and Docker images, but never a Cloud deploy.
- On any `vX.Y.Z` tag push, `.github/workflows/release.yml` promotes `main`
  to `production` only if the tagged commit is an ancestor of `main`;
  maintenance-branch tags skip promotion. The production migration
  confirmation in the release preflight likewise only runs for `main`.
- Promote `main` to `production` without a release via
  `.github/workflows/promote-main-to-production.yml` or
  `pnpm run release:cloud` (both main-only).
- The latest-release markers track the current major line on `main`. This
  `v3` branch disables the Docker `latest` tag gate in `pipeline.yml` and
  passes `--latest=false` to `gh release create` in `cut-release.yml`, so
  maintenance releases never claim the Docker `latest` tag or the GitHub
  "Latest release" badge.
- Do not change release/versioning flow without updating this skill and the
  impacted package guides.
