# Seeder Guidelines (`packages/shared/scripts/seeder`)

- Prefer `pnpm run seed -- <scenario>` over ad-hoc scripts or raw ClickHouse inserts (`pnpm run seed -- list` prints available scenarios).
- Preserve the CLI contract (`--project`, `--id-prefix`, `--seed`, `--dry-run`, `--scale`) and print clickable UI deep links at the end of runs.
- Scenario code must be deterministic for identical `--seed` values (derive IDs from `--id-prefix`, use seeded `Rng`).
- Keep ClickHouse `ORDER BY` prefixes aligned with realistic read queries (`project_id`, `start_time`, `trace_id`), and verify readback through the app or API after adding a scenario.
