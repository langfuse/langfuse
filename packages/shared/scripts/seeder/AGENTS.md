# Seeder

`pnpm run seed -- doctor` checks the stack and `pnpm run seed -- list` prints scenarios and flags; the `seed-test-data` skill covers choosing and running one.

## Rules for changes

- Values that land in a ClickHouse ORDER BY key (timestamps, observation `type` on v3, `start_time` on events) must not come from the sequential `Rng` stream or the wall clock: use `utcDayStartMs()` and `jitter(seed, index, max)` from `scenarios/rng.ts`. Stream-position randomness re-keys rows whenever an unrelated flag changes how much rng earlier code consumed, silently duplicating rows on re-run; `uniqExact` readbacks cannot see it.
- New scenario: add `scenarios/<name>.ts`, and register it in `scenarios/index.ts`; `seed -- list` picks up its description and flags.
- `seed-clickhouse.ts` (the `pnpm run dx` seed) also runs `gateway-budgets`, so local dx gets AI Gateway spend. PR previews seed only `many-traces`; run `gateway-budgets` there via the `langfuse-previews` skill.
- No customer data, no secrets, no fixtures that require model provider keys.
