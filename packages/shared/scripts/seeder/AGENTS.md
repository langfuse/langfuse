# Seeder — Agent Guide

If you need local test data (traces, observation trees, sessions, bulk rows,
v4 events), use the seed CLI. Do not write ad-hoc ts-node scripts or raw
ClickHouse inserts — the CLI handles env loading, preflight, batching,
verification, and deep links.

```bash
pnpm run seed -- doctor        # check the stack; prints the fix per failure
pnpm run seed -- list          # scenarios and flags (--json for machines)
pnpm run seed -- trace-tree --observations 5000 --breadth 500 --v4
pnpm run seed -- trace-tree --observations 12 --plain --v4  # SPAN/GENERATION/EVENT only (collapsed-by-default graph panel)
pnpm run seed -- trace-tree --observations 12 --v4 --tags "Zebra,apple,Ärger"  # extra trace tags (alphabetical tag filter ordering)
pnpm run seed -- trace-tree --observations 12000 --stride-ms 10 --v4  # more observations than the detail view loads; --stride-ms makes the startTime-ordered cap boundary exact (index < 10000 loads)
pnpm run seed -- deep-chain --v4  # 1401 sequential generations in ONE parent chain (depth = count; LFE-10959 layout stress)
pnpm run seed -- agent-timeline --turns 6 --v4  # realistic agent flow-with-loop over a timeline (graph view)
pnpm run seed -- agent-graph --v4  # graph-DENSE trace: ~1,350 distinct node-pair connections from 350 observations (trace-graph layout stress)
pnpm run seed -- agents-mvp --days 1 --relations-demo --reference-date 2026-12-10 --v4  # eight recent nested/parallel handoff traces and negative controls; direct only, use a fresh prefix
pnpm run seed -- agents-mvp --days 28 --activity-per-day 160 --v4  # optional local positive traffic, hourly/weekday variation; baseline controls unchanged
pnpm run seed -- agents-mvp --days 28 --workflows-per-day 240 --v4  # optional multi-agent handoff traces for a populated agent map; direct only
pnpm run seed -- agents-mvp --verify-only --reference-date 2026-12-10  # read back an existing fixture without writes; reuse its project, prefix and shape parameters
pnpm run seed -- agents-mvp --days 1 --mvp-cases --reference-date 2026-12-10 --v4  # fixed named-only two-agent trace crossing UTC buckets, plus unchanged baseline controls
pnpm run seed -- agents-mvp  # exact three-key agent scopes; propagated/overlapping names, two runs in one trace, nested/sibling/boundary-only controls, known/unknown/free cost; add --extra-agents 60 for viewport scheduling
pnpm run seed -- agents-mvp-api --base-url https://pr-123.preview.langfuse.com  # same synthetic fixture with OpenInference-positive boundaries over public ingestion; --project ID --api-key-file PATH for an isolated synthetic project; preview-only, no AWS; verify v4 propagation for up to 12 minutes; --verify-only --reference-date YYYY-MM-DD resumes without writes using the original UTC submission date
pnpm run seed -- agent-timeline --turns 120 --turn-gap-ms 60000 --v4  # ~2.5h wall clock: idle between turns, so the work is a few percent of the trace
pnpm run seed -- timeline-shapes --v4  # a dozen SMALL traces, one per timeline morphology (retry backoff, human wait, fan-out, slow tool, in-flight, instants, ...)
pnpm run seed -- timeline-shapes --shape retry-backoff --v4  # just one of them
pnpm run seed -- timeline-annotated --v4  # ONE trace with every row annotation at once (scores incl. +N overflow, 1 and 12 comments, costs, heat map, first-token mark) — for judging visual load
pnpm run seed -- support-agent --v4 --id-prefix <hex>  # demo-grade handcrafted support-copilot run (videos/screenshots)
pnpm run seed -- incident-session --id-prefix inc-4471-checkout-latency  # demo-grade multi-user v4 SESSION: 7 turns, 4 users, tool calls, nested sub-agent, refusal, typed scores + comments (session timeline videos/screenshots)
pnpm run seed -- long-session --traces 300 --observations-per-trace 8
pnpm run seed -- session-shapes --shape all        # chat / coding-agent / mixed / media v4 sessions
pnpm run seed -- session-shapes --shape media      # messages carrying @@@langfuseMedia:...@@@ refs (needs MinIO)
pnpm run seed -- session-threads  # session header thread counts, plus three-trace replay sessions for session transcripts: full replay (tool steps resent) and final-only replay (tool steps left out), and a session test run's judge trace linked to the full-replay session by target_session_id
pnpm run seed -- session-variety --sessions 120 --days 14  # many sessions for the sessions TABLE + its filters/search bar (topic ids, multi user/tag, 4 envs, session metadata, numeric+categorical+boolean scores, comments)
pnpm run seed -- many-traces --count 100000 --days 14
pnpm run seed -- agent-scope --count 1000000 --days 14 --names 1000  # native v4 rows: split/overlapping aliases, untagged descendants, short and 200-codepoint names
pnpm run seed -- filter-variety --traces 1200 --names 240 --v4  # readable root names with common/rare counts, varied types/envs/tags/levels/models/users/sessions
pnpm run seed -- outlier-traffic --days 90   # diurnal v4 traffic w/ cost/latency/token outliers (outlier chart strip)
pnpm run seed -- scored-traces --traces 24 --v4   # scores w/ spaces in the name
pnpm run seed -- score-distributions  # numeric distribution shapes: 0–1, 0.91–0.94, negative, near zero, span across zero
pnpm run seed -- topics --batch all  # 12 discovery + 3 assignment traces for Topics; v4 on, no model calls
pnpm run seed -- topics --batch evaluation --id-prefix topics-eval-s42  # 100 diverse requests, tool failures and successful outcomes
pnpm run seed -- topics-map  # 116 traces with PUBLISHED Intent/Issues maps on two rules (long names, tiny tiles, outliers); no model calls, for Topics results UI checks
pnpm run seed -- topics-map --processing-on  # same, with automatic processing on (no model check), so New live map/New snapshot open, e.g. after deleting every map
pnpm run seed -- topics-groups --traces 10000  # dense grouped maps on one live rule: Intent ~200 topics under 15 parent topics, Sentiment/Outcome ~200 topics under category labels (Neutral/Completed hidden), Issues 7 ungrouped topics on ~30% of traces; no model calls
pnpm run seed -- custom-models --v4  # project-level model definitions (tiered + single-tier, one price at 0) + a trace whose generations link to them, plus one unpriced model
pnpm run seed -- custom-models --v4 --usage-states  # same model fixtures plus root/child inferred, empty, zero, and error usage/cost states
pnpm run seed -- experiment-io  # one v4 experiment with three chat/nested JSON items
pnpm run seed -- experiment-filters  # three v4 runs over 60 items, shifted numeric/categorical/boolean scores, status, metadata and missing results
pnpm run seed -- experiment-io --compare  # same dataset plus a second run with a long chat output, for the comparison table
NEXTAUTH_URL=https://pr-<N>.preview.langfuse.com pnpm run seed -- evaluator-gallery --count 200  # project-owned evaluators via the seeded public API key
pnpm run seed -- docs-demo-project  # clean "Acme Corp / customer-support" project (id docs-demo) for docs videos; DOCS_DEMO_LLM_API_KEY adds an LLM connection
pnpm run seed -- docs-demo-prompts --project docs-demo  # then docs-demo-{prompt-usage,traces,traffic,datasets,evals}; used by the docs video recordings
pnpm run seed -- assistant-skills  # bundled assistant skills as production versions tagged in-app-agent; unchanged versions are reused
pnpm run seed -- assistant-skills --demo  # adds an instructions-only local-assistant-check skill with a fixed response
pnpm run seed -- assistant-skills --demo-files 25  # adds local-many-files with SKILL.md and 24 references for scrolling checks
pnpm run seed -- gateway-guardrails  # AI Gateway guardrails: org-wide email logging + SSN/card blocking on a seeded gateway key (printed)
pnpm run seed -- annotation-queue --review-sources  # annotation + eval + API + off-queue annotation on the first trace, observation, and session items
```

The last stdout line of a run is a JSON summary with `traceIds`,
`sessionIds`, `counts`, `verified` (ClickHouse readback), and `links` (UI
deep links). `--dry-run` predicts counts without writing; `--json` suppresses
progress output. Full usage and the need→command table live in the
`seed-test-data` skill (`.agents/skills/seed-test-data/SKILL.md`).

## Layout

- `cli.ts` — entry point (`pnpm run seed`, i.e. shared `seed:scenario`)
- `doctor.ts` — stack checks with remediation commands; scenarios run a fast
  preflight subset before writing
- `scenarios/` — one file per scenario plus shared `rng.ts`, `payload.ts`,
  `event-mirror.ts` (v3 observation → v4 `events_full` row), `verify.ts`
- `seed-postgres.ts`, `seed-clickhouse.ts`, `utils/` — the pre-existing
  `pnpm run dx` seed path; `seed-clickhouse.ts` also runs the
  `gateway-budgets` scenario, so local dx gets AI Gateway spend (PR previews
  seed only `many-traces`; run `gateway-budgets` there via the
  `langfuse-previews` skill)
- `README.md` — design rationale, contract, and roadmap

## Rules for changes

- Scenario names, flag names, and JSON summary keys are a public contract for
  agents and scripts: evolve additively, never rename or remove.
- Scenarios must be deterministic: take randomness from `Rng` (seeded via
  `--seed`), derive ids from `--id-prefix`, and never call `Math.random`.
- Any value that lands in a ClickHouse ORDER BY key (timestamps; observation
  `type` on v3; `start_time` on events) must NOT come from the sequential
  rng stream or wall clock: use `utcDayStartMs()` for time anchors and the
  stateless `jitter(seed, index, max)` for per-row variation. Stream-position
  randomness re-keys rows whenever an unrelated flag (e.g. payload size)
  changes how much rng earlier code consumed, silently duplicating rows on
  re-run; `uniqExact` readbacks cannot see it.
- Every scenario verifies its writes with a ClickHouse readback and fails
  loudly on mismatch.
- New scenarios: add `scenarios/<name>.ts`, register in `scenarios/index.ts`,
  update the skill and this file, and run
  `pnpm exec eslint scripts/seeder --fix` plus `pnpm run typecheck` in
  `packages/shared`.
- No customer data, no secrets, no fixtures that require model provider keys.
