---
name: git-workflow
description: |
  Use when committing, pushing, naming branches, opening PRs, resolving bot
  review threads, judging merge readiness, or changing release and production
  promotion in Langfuse repos.
---

# Git workflow

## Protected branches and approvals

Read [protected branches and PR approval](references/protected-branches.md) before pushing, assessing merge readiness, changing automation, or releasing. Keep approval policy there, not in other skills.

## Commits and pull requests

- Squash merges make the PR title the commit on `main`; `validate-pr-title.yml` checks it. Use Conventional Commits for local commit messages too.
- In the PR description, list impacted packages and the verification commands you ran.
- If a change is too large to review, split it into a stack of small chained PRs instead of widening one.

## Branch names

- Reuse a branch name the issue or task supplies; otherwise pick a descriptive one such as `codex/fix-score-tooltip`. Do not query Linear just to name a branch.
- Never use a `cursor/` prefix, even if a Cursor Cloud prompt asks for one.

## Bot review threads

Applies to Bugbot (`cursor[bot]`), `claude[bot]` (Claude Code, security-review action), `greptile-apps[bot]`, and `chatgpt-codex-connector[bot]`.

- After the fix commit is pushed, resolve each thread you fixed or deliberately skipped with the GraphQL `resolveReviewThread` mutation; unresolved threads block merge. This counts as part of the task even when the prompt only says fix, address, or reply.
- Skip a finding only when you are sure it is wrong; tell the human in plain language and invite them to doubt it, then resolve.
- If the task asked for a reply, post it, then resolve; resolving does not replace the reply.
- Do not post `@claude review` again unless a human asks. Leave human reviewer threads open.
- A skipped Bugbot finding still needs teammate approval; resolving it does not produce a clean latest-commit review.

## Release

- `main` is the only line that ships to Langfuse Cloud. `v3` is the OSS maintenance line: its releases produce a tag, GitHub release, and Docker images, never a Cloud deploy.
- `pnpm run release` dispatches `cut-release.yml`; a `vX.Y.Z` tag push makes `release.yml` promote `main` to `production` only when the tagged commit is an ancestor of `main`. `pnpm run release:cloud` promotes `main` without a release.
- At the next major GA (v5), move the Docker `latest` gate in `pipeline.yml` from `refs/tags/v4` to `refs/tags/v5` on `main` and disable it on the `v4` maintenance branch.
- Read `scripts/release.sh`, `scripts/release-preflight.sh`, and `release.yml` before changing the release or versioning flow, and update this skill and the impacted package guides when you do.
