---
name: seed-test-data
description: Use when you need local Langfuse test data (traces, sessions, v4 events, bulk rows, experiments, gateway spend) for UI or performance checks. Picks, runs, and extends seed CLI scenarios.
---

# Seed test data

## Choose a scenario

- If anything fails, run `pnpm run seed -- doctor` first; it prints the fix
  command per dependency. Do not debug Docker or ClickHouse by hand.
- `pnpm run seed -- list` prints every scenario, its flags, and defaults
  (descriptions are cut at 100 characters; `list --json` has the full text).
  Add `--dry-run` to preview counts and links without writing.
- Open the printed `links`; log in as `demo@langfuse.com` / `password`.
- Contract, determinism, and v3/v4 details:
  `packages/shared/scripts/seeder/README.md`. Topics fixtures and
  experiment-filter expectations have their own sections there.

## Gotchas

- v4 rows show only with the per-user "V4 preview" sidebar toggle (or
  `LANGFUSE_MIGRATION_V4_WRITE_MODE=events_only`); `many-traces` is v3-only.
- Table views default to the last day; widen the time range for scenarios
  spread over `--days`.
- Re-runs with the same `--seed` and flags reuse ids. Changing a flag that
  moves timestamps (such as `--stride-ms`) on the same ids leaves both
  versions, since `start_time` is an events ORDER BY key; use a fresh
  `--id-prefix`.
- In `support-agent` the `--id-prefix` is the trace id and in
  `incident-session` the session id; a fresh prefix gives a clean demo take.
- `assistant-skills` and `evaluator-gallery` write through the public API of
  the running app at `NEXTAUTH_URL` (default `http://localhost:3000`), which
  also sets the printed links; point it at a preview URL to seed a preview.
- `session-shapes --shape media` uploads fixtures to MinIO.

## Extend a scenario

Add `packages/shared/scripts/seeder/scenarios/<name>.ts` and register it in
`scenarios/index.ts`. Scenario names, flags, and JSON summary keys are an
additive-only contract. Follow the ORDER BY key rules in
`packages/shared/scripts/seeder/AGENTS.md`.
