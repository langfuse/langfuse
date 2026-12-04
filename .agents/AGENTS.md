# Agent Guidelines for Langfuse

- Keep changes scoped; avoid unrelated refactors.
- Prefer existing components in `web/src/components/design-system` before creating or reusing components from `web/src/components`.
- Use sentence case for UI headings, navigation labels, and titles ("Prompt management", "Human annotation", "Upgrade plan").
- Never put internal ticket IDs or tracker URLs in code comments, commit messages, PR titles/descriptions, changelogs, or public docs; keep identifiers in branch names only.
- Code comments explain non-obvious behavior or constraints for future readers, never PR/review history or narration of what the code does.
- Do not add or widen ESLint/Oxlint disable directives without explicit approval.
- Run Node-installed binaries via `pnpm` (never `./node_modules/.bin/*`). Quote file paths in shell commands to avoid globbing Next.js dynamic routes.
- Never commit secrets or credentials; keep `.env*.example` in sync with required env vars.
- Prefill local test data with `pnpm run seed` (`pnpm run seed -- list`), never ad-hoc scripts or raw ClickHouse inserts.
- Match tests to risk: add a focused test only when it is fast, low-mock, and fails without the change. Skip tautologies, mock-only assertions, and brittle UI click-throughs; extend the closest existing suite first.
- Never hand-edit generated outputs (`generated/**`, `web/.next/**`, `*/dist/**`, `packages/shared/prisma/generated/**`). Public API contract changes (`web/src/pages/api/public/**`, `web/src/features/public-api/types/**`, `fern/apis/**`) must update Fern sources and pass `pnpm run openapi:check`.
- Verification gotchas: turbo shares cache across worktrees (pass `--force` to guarantee execution and quote the `Cached:` line); rebuild `@langfuse/shared` before filtered `typecheck`; `pnpm exec knip` is CI-required; run `pnpm run agents:sync` and `pnpm run agents:check` after changing `.agents/**` or `AGENTS.md`.
- In Cursor Cloud, `scripts/agents/start-cursor-cloud.sh` owns the local stack (ports 3000/3030); rerun it after web/worker production code changes rather than starting a second server or invoking Compose directly with host `.env`.
- Open PRs as reviewable (not drafts) unless asked; apply the `cursor` label after opening. Add `preview` only when a live deployment helps verify UI/e2e changes. Resolve fixed or deliberately skipped bot review threads (`cursor[bot]`, `claude[bot]`, `greptile-apps[bot]`, `chatgpt-codex-connector[bot]`) after pushing fixes; see `.agents/skills/git-workflow/SKILL.md`.
