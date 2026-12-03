# Agent guidelines for Langfuse

CI already enforces formatting, lint, types, knip, the OpenAPI export, the
client-bundle scan, agent-guidance placement, and repo diff rules (ticket ids,
skipped tests, unapproved lint suppressions). This file holds only what those
checks cannot catch.

Maintainers: the handbook is `content/handbook/**` in `langfuse/langfuse-docs`.
Read `.agents/ARCHITECTURE_PRINCIPLES.md` before data-model work.

## Working rules

- Keep changes scoped; no unrelated refactors or side fixes.
- Check `web/src/components/design-system` before creating or reusing a
  component, and extend it rather than adding a parallel one.
- UI headings, navigation labels, and titles use sentence case ("Prompt
  management", "Upgrade plan").
- Delegate broad code search and log or test-output trawls to a subagent.
- Tests: one focused test per fix or behavior change, at the cheapest level
  that catches the regression, in the suite that owns the behavior. Run it
  without the fix and see it fail. No tests that restate the diff, assert only
  on mocks, or click through mock-heavy UI. Import constants instead of
  copying limits unless the test pins the value on purpose. When types or
  existing tests already cover a change, ship without a new test and say why
  in one line of the PR.
- Local data: `pnpm run seed -- list` shows scenarios; extend a scenario when a
  bug's data shape is missing (`packages/shared/scripts/seeder/AGENTS.md`).
  Never ad-hoc scripts or raw ClickHouse inserts. Inspect local databases
  read-only (ports and credentials in `docker-compose.dev.yml`).
- Run Node binaries through `pnpm`, never `./node_modules/.bin`. Quote paths
  in shell commands: Next.js route folders like `[projectId]` are globs in zsh.
- Never hand-edit `generated/**`; change `fern/apis/**` and regenerate.
- Ticket ids (`LFE-1234`) and tracker URLs stay out of commit messages and PR
  bodies too; CI only checks diffs and PR titles. Branch names may carry them.
- Code comments describe current behavior, not change or review history.

## Pull requests and handoff

- Open PRs as reviewable, not drafts, unless a human asks. Follow
  `git-workflow` for branches, Bugbot, and protected paths.
- A full-stack preview (`pr-<N>.preview.langfuse.com`) exists only after you
  add the `preview` label. Slots are capped: use it for UI or end-to-end flows,
  not docs, CI, or backend changes that tests cover. Debug one with
  `langfuse-previews`.
- For user-visible changes, post proof (screenshot, video) and click-path test
  steps with the seed command on the PR, not only in chat.
- Resolve each bot review thread you fixed or skipped once the fix is pushed.
  If you skip one, tell the human why and invite them to doubt it.
- Use Linear only when the task needs it (`linear-agent-writes`).
- Handoffs lead with a one-sentence TL;DR and ask for at most two human
  actions.

## Cursor Cloud

- The GitHub token is read-only; ignore `push: false`.
- The stack runs from `scripts/agents/start-cursor-cloud.sh`. Do not start
  Compose directly or a second web/worker on 3000/3030. Rerun the script after
  changing web or worker code, before browser checks.
- After opening a PR, leave one comment on what a reviewer should doubt, only
  when GitHub attributes it to Cursor.

## Verification

- `lint` and `typecheck` are cached turbo tasks shared across worktrees, so a
  pass may be a replay. Quote the `Cached:` line; force a run with
  `pnpm exec turbo run lint --force` (`--no-cache` does not re-run).
- `@langfuse/shared` resolves to `dist`. Before a filtered typecheck after
  switching branches, run
  `pnpm --filter=shared run db:generate && pnpm --filter=shared run build`.
- Check rendering changes in a browser when the outcome is uncertain;
  otherwise hand over the URL and name what you did not check.
- End with each check's summary line and name the checks you skipped.

## Agent guidance

`.agents/` is canonical; root `AGENTS.md` is a symlink and provider folders
are generated. Put guidance in the narrowest `AGENTS.md` that owns it, and
edit skills with `.agents/skills/skill-creator/SKILL.md`.
