# Langfuse Seed CLI

One command to put any local test state into Langfuse — for developers and
for coding agents.

```bash
pnpm run seed -- doctor                  # check the stack, get the exact fix per failure
pnpm run seed -- list                    # scenarios and flags (--json for machines)
pnpm run seed -- trace-tree --observations 5000 --breadth 1000 --v4
pnpm run seed -- long-session --traces 300 --observations-per-trace 8
pnpm run seed -- many-traces --count 100000 --days 14
```

Every run validates its declared target, writes directly to the local
datastores or through a seeded environment's public API, verifies its writes
with exact readbacks, and prints UI deep links plus a machine-readable JSON
summary as the last stdout line. This file is the design explainer; the command
reference for agents lives in [AGENTS.md](./AGENTS.md) and the
`seed-test-data` skill.

## Why this exists

Two consumers need local seed data and both were underserved:

1. **Coding agents.** "Test the trace list with real data" used to end in
   ad-hoc ts-node scripts and Docker/ClickHouse debugging loops. Now
   `doctor` diagnoses the whole stack with a remediation command per
   failure, and the `seed-test-data` skill routes agents to a one-liner.
2. **Developers.** The default dx seed produces data the frontend shrugs
   at. These scenarios produce the shapes that actually break products:
   thousand-child fan-outs, 60-level chains, megabyte malformed payloads,
   unicode, monster sessions, 100k-trace lists.

The core design: every scenario is a plain function `(params) =>
SeedSummary` with two faces — the CLI for agents, and (future) direct
programmatic calls from the dx seed chain.

## Scenarios

Every scenario registered in `scenarios/index.ts`, in that order. Defaults below are the flag defaults in code.

| Scenario | Covers | Key flags |
| --- | --- | --- |
| `trace-tree` | one trace with a large, branching observation tree: all ten observation kinds by default (SPAN, GENERATION, and EVENT only with `--plain`), a guaranteed depth backbone, a hub node with many children, errors/retries/missing end times, and a configurable payload | `--observations` (default 200), `--depth` (default 8), `--breadth` (default 30), `--payload-bytes` (default 25000, max 50 MB), `--stride-ms` (default 0), `--payload-style json\|text\|malformed\|unicode\|bignum\|base64` (default `json`), `--v4` (default false), `--async-parents` (default false), `--plain` (default false), `--scores-per-node` (default 0, 0–100), `--tags` (default empty) |
| `agent-timeline` | one trace: a realistic LangGraph-style refine-loop agent (planner → retriever → generator → critic → loop) unrolled over N turns, with observations staggered across a real timeline and langgraph_node/step metadata | `--turns` (default 6), `--turn-gap-ms` (default 0), `--timing-only` (default false), `--v4` (default false) |
| `agent-graph` | one trace that is large as a graph, not as a tree: many distinct langgraph_node names with parallel branches per super-step, so the aggregated graph gets thousands of distinct node-pair connections from a few hundred observations. Defaults are about 1,350 connections | `--nodes` (default 60), `--steps` (default 70), `--parallel` (default 5), `--v4` (default false) |
| `agent-scope` | batched native v4 observations across exact agent-name aliases, including overlap, untagged descendants, a configurable name pool, and a 200-codepoint name. Always writes events; there is no `--v4` switch | `--count` (default 100000), `--days` (default 14), `--names` (default 1000) |
| `agents-mvp` | named executions and directly labeled model/tool observations across the three exact stored aliases; propagated, split and overlapping names; two runs in one trace; genuine nested calls through unlabeled wrappers; sibling, boundary-only, conflicting and missing-parent controls; paid, unknown and free models | `--days` (default 7, 1–30), `--extra-agents` (default 0, 0–200), `--activity-per-day` (default 0, 0–1000), `--workflows-per-day` (default 0, 0–1000), `--showcase` (default false), `--relations-demo` (default false), `--mvp-cases` (default false), `--verify-only` (default false), `--reference-date` (default empty, `YYYY-MM-DD`), `--v4` (default true) |
| `agents-mvp-api` | the same deterministic Agents fixture through public ingestion, restricted to disposable PR preview hosts and the standard synthetic demo key; verifies v4 rows, exact identity/boundary metadata, parent chains, user/environment and paid/unknown/free cost. Verification waits up to 12 minutes for dual-write propagation. Does not accept `--showcase`, `--relations-demo`, or `--workflows-per-day` | `--days` (default 6, 1–6), `--extra-agents` (default 0, 0–200), `--activity-per-day` (default 0, 0–100), `--mvp-cases` (default false), `--v4` (default true), `--base-url` (default empty, or `NEXTAUTH_URL`), `--api-key-file` (default empty), `--verify-only` (default false), `--reference-date` (default empty; writes use today UTC, verify-only requires the original submission date) |
| `assistant-skills` | bundled assistant skills imported through the seeded public API key, with production labels and an assistant catalog tag; unchanged versions are reused | `--demo` (default false), `--demo-files` (default 0; 1–100 includes `SKILL.md`, 0 disables), `--tag` (default `in-app-agent`) |
| `deep-chain` | one trace whose observations form a single deep parent chain of sequential generations (child starts after parent ends; depth = observation count) — the mis-parented-instrumentation shape that collapses tree/timeline layouts at extreme depth | `--observations` (default 1401), `--v4` (default false) |
| `evaluator-gallery` | project-owned code evaluators for gallery pagination and infinite-scroll testing; reconciles deterministic names through the seeded public API key so local and PR preview environments are supported | `--count` (default 200) |
| `experiment-io` | one v4 experiment with three structured I/O items: chat messages, retrieval results, and a nested plan | `--v4` (default true), `--compare` (default false; a second run whose chat output needs a taller comparison row) |
| `experiment-filters` | three v4 experiments over a shared dataset, with shifted numeric, categorical and boolean scores, status and metadata. Filter C misses every sixth item; each run omits every sixth quality score | `--items` (default 60), `--extra-score-names` (default 0), `--v4` (default true) |
| `gateway-budgets` | AI Gateway spend for the Budgets page in the organization's gateway ingestion project: gateway-only members with one key each, plus a service key, and requests over the past days with a growth trend and quiet weekends. Five of the busiest keys and three busy users get spend limits. Also runs from `pnpm run ch:seed` | `--days` (default 90), `--requests-per-day` (default 300), `--users` (default 36), `--v4` (default true; checks the events tables, writes events only) |
| `gateway-guardrails` | AI Gateway guardrails in the project's organization: an organization-wide guardrail that logs emails, and one that blocks SSNs and card numbers on a seeded gateway key whose secret the run prints. Writes Postgres only | — |
| `gateway-traffic` | AI Gateway requests in the organization's gateway ingestion project: one GENERATION per request on the gateway service, its key, and the key's user, plus a few SDK events. One model has no price. Creates gateway keys up to `--keys`, plus one service key bound to no user | `--days` (default 30), `--requests-per-day` (default 40), `--keys` (default 4), `--v4` (default true; checks the events tables, writes events only) |
| `long-session` | one session with many traces for session-detail and virtualization work; creates the Postgres `trace_sessions` row the session page requires | `--traces` (default 120), `--observations-per-trace` (default 6), `--payload-bytes` (default 2000), `--minutes` (default 180), `--session-id` (default empty), `--v4` (default false) |
| `many-traces` | trace-list and filter performance via `numbers()` bulk SQL; parent/score/prompt/session links all resolve. v3 only — there is no `--v4` flag, and the traces show as not found in events-only mode | `--count` (default 10000), `--days` (default 3), `--observations-per-trace` (default 5), `--scores-per-trace` (default 2), `--rich-payloads` (default false) |
| `filter-variety` | readable root names with common and rare workflows, real v4 roots and children, varied observation types, environments, tags, levels, models, users, sessions, and metadata | `--traces` (default 1200), `--names` (default 240, 1–240; traces must be at least `names`), `--v4` (default true) |
| `outlier-traffic` | diurnal base traffic over the past N days with deterministic cost/latency/token outliers and hour-long latency incidents — built for the outlier chart strip above the trace table | `--days` (default 90), `--traces-per-day` (default 120), `--incidents` (default 3), `--v4` (default true) |
| `score-distributions` | synthetic numeric scores for the distribution chart: 0–1, a 0.91–0.94 cluster, negatives, a near-zero cluster, and a span across zero, on shared traces so two series can be compared. Prints Scores analytics links | — |
| `scored-traces` | standalone traces with mixed current/legacy Python and JavaScript SDK attribution, each carrying numeric + categorical scores whose names contain spaces (e.g. "Rouge Score") at observation and trace level, plus dual-level score names ("confidence", "verdict") present at both levels on the same trace, and independently rotated filter vocabulary (quality/relevance numerics, sentiment categories, safe/correct booleans, `tier` metadata, environments, SPAN/EVENT/RETRIEVER types) | `--traces` (default 24), `--v4` (default false) |
| `session-shapes` | diverse v4 session shapes for the session-detail view: a clean multi-turn CHAT session (renders as chat), a coding/AGENT session whose I/O lives on AGENT/TOOL observations with no GENERATION, a MIXED session, and a MEDIA session whose messages carry `@@@langfuseMedia:...@@@` references (inline image, several references in one message, and a link-only payload). The media shape uploads its assets to MinIO | `--shape chat\|agent\|mixed\|media\|all` (default `all`), `--turns` (default 8), `--v4` (default true) |
| `session-threads` | session header thread counts: single-thread traces, multi-thread traces, and both in one session. Also three-trace replay sessions for session transcripts: full replay (tool steps resent) and final-only replay (tool steps left out) | `--v4` (default true) |
| `session-variety` | many sessions spread across the sessions table filters: searchable topic ids, 1–3 users and 1–3 tags, four environments, session metadata (tier/region/channel/topic), numeric, categorical and boolean scores, comments on a quarter of them, and real spread in duration, trace count, cost and tokens | `--sessions` (default 60), `--days` (default 7), `--v4` (default true) |
| `annotation-queue` | two human-annotation queues for the annotate UI: a "core types" queue with one of every score-field render path (categorical toggle/combobox, boolean, ranged/decimal/unranged numeric, text) over fresh trace items, and an "edge cases" queue adding archived/stale/partial scores, comments, and observation/session/deleted/completed items | `--core-items` (default 12), `--setup-demo` (default false), `--score-config-count` (default 9, 9–500), `--review-sources` (default false), `--v4` (default true) |
| `custom-models` | project-level model definitions (one tiered with a condition-gated second tier and a usage type priced at 0, one single-tier) plus a trace whose generations link to them, and one generation whose model matches no definition so its badge opens the create dialog. `--usage-states` adds root/child inferred, empty, zero, and error usage/cost fixtures | `--v4` (default false), `--usage-states` (default false) |
| `support-agent` | one demo-grade, fully handcrafted trace: a customer-support copilot resolving a duplicate-charge refund — input guardrail → intent classification → parallel context fan-out (CRM/billing/tickets) → 3-turn ReAct loop (llm.chat + Stripe tools) → drafted reply → output guardrail → send | `--v4` (default false), `--days-ago` (default 0), `--fail` (default false; the first refund attempt errors and the agent retries) |
| `incident-session` | one demo-grade, fully handcrafted multi-user v4 session: an on-call copilot and four engineers work a checkout-latency incident over seven turns — parallel, untraced and failing tool calls, a nested sub-agent, reasoning, markdown answers, a guardrail-flagged refusal, typed session scores and comments | `--v4` (default true) |
| `timeline-annotated` | one trace carrying every row annotation at once: scores (one, two, and four collapsing to +1), comments (one and twelve), costs, duration and cost heat maps, and a streaming first-token mark, with plain rows beside them | `--v4` (default false) |
| `timeline-shapes` | a dozen small traces (4–25 observations each), one per timeline morphology: rag answer, streamed chat, parallel fan-out, retry backoff with widening gaps, a 13-minute wait on a human, one slow tool dwarfing everything, an error cascade with failover, in-flight spans, zero-duration checkpoints, a ten-level ladder, 24 flat siblings, and a three-turn agent loop | `--shape all\|rag-answer\|streaming-chat\|parallel-fanout\|retry-backoff\|waiting-on-approval\|slow-tool\|error-cascade\|still-running\|checkpoint-marks\|deep-ladder\|flat-siblings\|mixed-loop` (default `all`), `--v4` (default false) |
| `topics` | synthetic topic discovery: 12 traces across three themes plus three assignment traces, or 100 varied evaluation requests with tool outcomes. Makes no model calls | `--batch all\|discovery\|assignment\|evaluation` (default `all`), `--v4` (default true) |
| `topics-map` | published Intent and Issues maps for 116 traces, two live rules, and two snapshots with fully or partially priced results. Includes long topic names, outliers and traces awaiting a map. Writes v4 events and makes no model calls. There is no `--v4` switch | `--processing-on` (default false) |
| `topics-groups` | dense grouped Topics maps on one live rule: Intent with about 200 topics under 15 parent topics, Sentiment and Outcome with about 200 topics under category labels (Neutral and Completed hidden), and Issues with 7 ungrouped topics on about 30% of the traces. Writes v4 events and makes no model calls. There is no `--v4` switch | `--traces` (default 10000, minimum 100) |

Common flags, accepted by every scenario: `--project` (default: the seeded example project), `--environment` (default `default`), `--seed` (default 42), `--id-prefix` (default `<scenario>-s<seed>`), `--dry-run` (default false; instant arithmetic counts, writes nothing), `--json` (default false; machine mode: pure-JSON stdout).

Use `filter-variety --traces 1200 --names 240` for filter/search work on both Traces and Observations. Every requested name appears on a real root observation; repeated workflows produce varied counts. Generations link to existing project prompts when available. A fresh `--id-prefix` adds an independent fixture.

The default local demo project includes two weeks of support activity for seven-day comparisons. To reproduce it separately, run `pnpm run seed -- agents-mvp --showcase --days 14` and open the printed Agents link. **Support triage** mixes recorded executions with traces that have only labeled model and tool calls. **Help center** has named observations but no recorded starts. **Knowledge search** can execute twice in one trace. The most recent examples include nested handoffs and independent siblings. The direct seed uses OpenInference metadata so these examples survive local event-table rebuilds.

For a walkthrough, start in **Support triage**, select a run and inspect the nested search and reply. Open **Help center** to see how traces look without recorded starts. Open the printed session link to see an initial question and a follow-up from the same user. Compare the two versions of `demo/support-reply` in Prompts. Filter Tracing by the `timeout` tag or a false **Request completed** score. In the default development project, the seed adds up to eight failed traces to the existing Default annotation queue and preserves completed reviews on replay. The showcase writes synthetic sessions and prompts in Postgres alongside the ClickHouse data. It requires no provider key. Use `--verify-only` for readback without writing.

For Agents, run `pnpm run seed -- agents-mvp`. `Policy desk` has six directly labeled observations per day split across `attributes.agent.name`, `lc_agent_name` and `attributes.gen_ai.agent.name`; one model row carries all three and must count once. `Researcher` has two verified executions in the `sibling-executions` trace. `Planner` calls `Researcher` through an unlabeled tool and wrapper in `nested`; the sibling trace must produce no call edge. `Boundary only` has a named execution and unlabeled model/tool descendants. `Unknown pricing` has no recorded cost and `Free model` has explicit zero cost. `Chain only`, `Model only` and `Agent setup` (`create_agent`) are discoverable names without a recognized execution. Conflicting identities and a missing parent exercise conservative run/relationship handling. The default window is seven completed UTC days, split between `synthetic-alex` and `synthetic-sam` users. For fuller local charts, use `pnpm run seed -- agents-mvp --days 28 --activity-per-day 160 --v4`. This optional direct-only mode adds eight agents with business-hour peaks, quieter weekends, a growth trend, variable duration/tokens/cost and occasional failed, unknown-price and free calls. Added traces use `metadata.fixture=activity`; baseline sibling, nested and negative controls retain their original IDs and values. The nominal daily execution count accepts 0–1,000 and defaults to zero. The public API scenario supports the same optional traffic pattern at a lower limit of 100 nominal executions per day and up to six completed UTC days. Add `--mvp-cases --reference-date 2026-12-10 --days 1` for the fixed design-review case: a single unmarked trace carries ten `Researcher` observations and two `Planner` observations across December 8–9 UTC. It represents one inferred run per agent, and provides no caller/callee evidence. Use the absolute window `2026-12-08T00:00:00Z` through `2026-12-10T00:00:00Z` to include both buckets. The direct scenario accepts a fixed `--reference-date YYYY-MM-DD` so repeated seeding preserves the same timestamps; choose a fresh `--id-prefix` when changing the anchor date. Add `--verify-only` with the original project, prefix, reference date and fixture parameters to read back existing rows without inserting them again. Verification splits large trace sets into bounded disjoint batches. Use `--days 1 --extra-agents 60` for a gallery longer than one viewport; seed a second copy with `--environment staging --id-prefix agents-staging` to test environment filters without changing the original fixture.

For a focused recent-calls demo, add `--days 1 --relations-demo --reference-date 2026-12-10` with a fresh prefix. This direct-only option appends eight traces at 23:56–23:59 UTC on the last completed day, after ordinary traffic: three repeated support → knowledge → research workflows with a parallel quality review, two planner → policy → archive workflows, and sibling-only, conflicting-identity and missing-parent controls. All positive calls have complete parent chains through unlabeled tools and recognized agent starts. The models mix paid, free and unknown recorded cost; baseline fixtures remain unchanged. The summary includes a gallery link pinned to the final five minutes of that completed day; open **Calls in recent traces** there.

To seed a disposable PR preview without cluster credentials, use:

```bash
pnpm run seed -- agents-mvp-api --base-url https://pr-123.preview.langfuse.com
```

This runs the same fixture builder and defaults to the public synthetic seed key. For an isolated synthetic project, create it and a project API key through the product UI, save `host`, `projectId`, `publicKey` and `secretKey` in a private JSON file outside the checkout, then pass `--project <id> --api-key-file /tmp/agents-preview-key.json`. The file must match the exact preview origin and target project; its key material is never included in the summary or resume command. Public-ingestion positive boundaries use explicitly synthetic OpenInference markers, while the direct scenario retains native Pydantic-shaped scope evidence. Agent setup and conflicting names remain unchanged. Other hosts, embedded URL credentials and redirects are rejected. The key must authorize the requested project. The command checks every result in the ingestion API's multi-status response, then follows v2 observation cursors until absent and verifies the stored IDs, exact metadata, parent chains, user/environment and recorded cost. An empty page with a cursor does not end verification. For a richer isolated preview, use `--days 6 --activity-per-day 40 --mvp-cases --reference-date 2026-12-10` and the absolute window `2026-12-04T00:00:00Z` through `2026-12-10T00:00:00Z`. Public API writes support up to six completed UTC days (the default), because legacy propagation only joins trace context from a rolling seven-day window. Use the direct `agents-mvp` scenario for older fixture history. Dual-write propagation can take ten minutes; the verification budget is twelve minutes. It polls one canary trace while waiting, retains fully verified traces and honors API `Retry-After` responses. Read and response-body timeouts retry within the same deadline; ingestion write timeouts are not retried automatically. After ingestion is accepted, the command prints its UTC reference date and an exact resume command. Use `--verify-only --reference-date YYYY-MM-DD` with that original submission date to resume readback without posting events or shifting the fixture across UTC midnight. New writes accept only today’s UTC reference date; it defaults to today. The JSON summary includes the resolved `reference-date`. An `events_only` preview rejects this legacy ingestion path explicitly. Use the cluster-backed `agents-mvp` command for that deployment mode. Add `--dry-run` to validate the payload without sending requests.

For queue setup testing, use `annotation-queue --setup-demo --core-items 4`.
It seeds Answer quality and Safety review queues with different, nonalphabetical
score config orders and a shared Feedback config, plus a Start here queue with
four pending items and intentionally empty `scoreConfigIds`. This empty queue is
a test fixture; the application still requires a config when saving. The demo
uses separate queue names and adds `-setup` to the ID prefix, preserving the
default keyboard QA fixtures. It includes observation, session, and completed
examples but skips the missing-object item.

Add `--score-config-count 60` to seed a larger, varied project catalog. With
`--setup-demo`, Answer quality selects 35 fields and Safety review selects 34,
using different subsets and orders; Start here stays unconfigured. The default
is nine configs, and the supported range is 9–500. Use a fresh project and
`--id-prefix` for an independent fixture: queue names are reused within a project.

Scenarios compose: e.g. a session where one trace has zero observations is
two `long-session` runs sharing a `--session-id` with different
`--id-prefix` values.

### Managed assistant skills

With the seeded local web app running, import the checked-in assistant catalog:

```bash
pnpm run seed -- assistant-skills
```

This imports the checked-in Halo skills and their complete text-file trees through `/api/public/skills` using the synthetic seed API key. Manual Halo skills are maintained under `packages/langfuse-skills/manual/halo/` (with `langfuse/SKILL.md` merged with reference files synced from `langfuse/skills`). MCP serves both original upstream skills independently. Resource contents and paths relative to the skill's `SKILL.md` are preserved. The scenario adds the `in-app-agent` tag and labels each imported version `production`. Re-running reuses unchanged versions. Names match each skill's frontmatter, so `--seed` and `--id-prefix` do not create independent copies. The scenario verifies all production file contents through the API and prints UI links. Use `--dry-run` to inspect the catalog without writing, or `--tag <tag>` to select a different catalog tag.

For a distinct end-to-end check, run `pnpm run seed -- assistant-skills --demo`.
It also creates an instructions-only `local-assistant-check` skill. Open the
seeded project, open the assistant, start a new chat and send:
"Run the local assistant check skill." The expected response is exactly
"Hosted skills are connected." Open Skills → local-assistant-check to inspect
its `SKILL.md` instructions.

For file-list and usage-layout checks, run `pnpm run seed -- assistant-skills --demo-files 25`. This also creates `local-many-files` with 25 files: `SKILL.md` and 24 synthetic reference files. The count can be 1-100; the default of 0 leaves this fixture out. The fixture does not receive the assistant catalog tag. Open the skill's Usage tab to check scrolling with a long file list.

To use these skills in the local assistant, set the following worker environment
and restart the worker:

```dotenv
LANGFUSE_AI_FEATURES_HOST=http://localhost:3000
LANGFUSE_AI_FEATURES_PUBLIC_KEY=pk-lf-1234567890
LANGFUSE_AI_FEATURES_SECRET_KEY=sk-lf-1234567890
LANGFUSE_IN_APP_AGENT_SKILLS_TAG=in-app-agent
```

The keys above are the public synthetic development fixtures. The assistant exposes repository skills and tagged hosted production skills through a read-only Mastra `SkillSource`. Mastra discovers the skills and loads their instructions and references. Hosted manifests take precedence by name; missing, unselected, or failed hosted lookups fall back to repository skills. A failed hosted catalogue request retains the repository catalogue. Leaving the tag unset uses only repository skills and makes no skill API requests.

Selected manifests and file content are cached for each run. Failed content requests can be retried; caller cancellation propagates. Edit an imported skill in Skills, create a version and assign `production`; the next assistant run discovers the updated version. The checked-in catalogue supplies both the seed input and the runtime repository skills.

### Experiment filter fixture

`NEXTAUTH_URL=http://localhost:3010 pnpm run seed -- experiment-filters --id-prefix experiment-targets`
creates the runs **Filter A**, **Filter B**, and **Filter C** over 60 shared
items. Their distinct numeric `quality`, categorical `verdict`, boolean
`approved`, status, item metadata (`category`, `cohort`) and event metadata
(`region`, `variant`) make experiment targeting visible. Filter C omits items
6, 12, …, 60. Each run also omits ten quality scores.

For `quality > 0.8`, the per-experiment matches are:

| Experiment | Matching item numbers, repeated every six items | Count |
| ---------- | ----------------------------------------------- | ----- |
| Filter A   | 4, 5                                            | 20    |
| Filter B   | 2, 3                                            | 20    |
| Filter C   | 1                                               | 10    |

Adding `level:ERROR` to Filter B narrows its matching items to 2, 8, …, 56
(10 items). These are per-experiment matches; the comparison table's item
coverage mode still determines how the sets are combined.

For query-volume and suggestion-cardinality checks, use a fresh prefix:

`pnpm run seed -- experiment-filters --items 12000 --extra-score-names 600 --id-prefix experiment-options-perf`

This creates 34,000 events and 130,000 scores. Each event gets one additional
numeric score, cycling through 600 names; Filter B places those scores on the
trace, while A and C place them on the root observation. Readback verifies both
row counts and the expected quality matches (4,000 / 4,000 / 2,000).

## Topics

```bash
pnpm run seed -- topics
pnpm run seed -- topics --batch evaluation --id-prefix topics-eval-s42
```

The default seeds discovery and held-out assignment traces; `evaluation` adds varied requests and tool outcomes. Both include v4 events and make no model calls. Theme/outcome labels stay out of trace metadata and I/O.

Use `--batch discovery`, summarize those traces, then update topics with **Small sample mode**. Process `--batch assignment` after the map is published to check assignment to existing topics. These processing steps require configured models. The evaluation batch also needs small sample mode for facets with fewer than the normal minimum of applicable summaries. Use `pnpm run seed -- list` for flags.

```bash
pnpm run seed -- topics-map
```

`topics-map` skips the models: it writes summaries, two rules (an unfiltered one and a long-named rule whose tag filter matches its 48 traces, both named `Seed: …` so existing rules are never overwritten) and completed Intent and Issues maps with 2D coordinates, so the treemap, list and map views render right away. Topic sizes range from 34 traces down to 2, and the map includes long topic names, outliers and four traces awaiting a map.

On a project without Topics settings, the fixture stores synthetic models with automatic processing off. A model check against them fails, so Settings cannot turn Topics on. Add `--processing-on` to turn it on without that check, for flows that need it, such as creating a live map after deleting every map. A run that calls a model then fails against the synthetic connection.

The CLI prints links to two published snapshots with synthetic prices. **Seed: checkout snapshot** totals $0.50 ($0.42 for processing and $0.08 for naming). **Seed: partially priced snapshot** shows $0.28 with incomplete processing prices. On a fresh fixture, the map picker shows **$0.16** for **Seed: all traces** and **$0.06** for the enterprise map. Both share a $0.12 summary. The first map also owns a $0.10 topic name. Each snapshot owns its $0.08 renamed billing topic and reuses the other names. Replaying the same fixture replaces its five synthetic cost summaries and reuses its original topic versions. For the pre-run forecast, add discovery traces with `pnpm run seed -- topics` and select **New snapshot → Estimate cost**.

```bash
pnpm run seed -- topics-groups --traces 10000
```

`topics-groups` writes dense grouped maps on one live rule and makes no model calls. Intent has about 200 topics under 15 parent topics. Sentiment and Outcome have about 200 topics under category labels, with Neutral and Completed hidden. Issues has 7 ungrouped topics on about 30% of the traces. `--traces` defaults to 10000 and must be an integer of at least 100.

## The contract (additive-only)

Scenario names, flag names, JSON summary keys, and exit-code semantics are a
public contract for agents and scripts — evolve them additively, never
rename or remove.

- The last stdout line is a JSON summary: `traceIds`, `sessionIds`,
  `counts`, `verified` (exact `uniqExact` ClickHouse readbacks — every key
  is asserted, shortfalls exit non-zero), `links`, `durationMs`.
- Every error prints `error:` and `fix:` lines, never a stack trace —
  including a missing `.env` (the CLI is a thin bootstrap in `cli.ts` that
  prechecks env vars before importing `src/server`, whose env schema would
  otherwise throw at import).
- Determinism: same `--seed` and flags produce byte-identical data. Ids
  never contain dates; timestamps anchor to the current UTC day, so
  same-day re-runs overwrite in place and later-day re-runs re-anchor the
  same ids. Independent copies come only from `--id-prefix`.

## Data integrity guarantees

Seeded data behaves like production data:

- parents start before and end after their children (waterfall containment,
  in scenarios and in the bulk SQL)
- `completion_start_time` (TTFT) falls inside the generation's duration
- scores reference observations and sessions of their own trace; each score
  name maps to exactly one data_type; BOOLEAN string values are
  `True`/`False` (production casing)
- generations link to real Postgres prompts (the trace-detail prompt badge
  resolves) or carry NULLs — never fabricated ids
- session/user pools are `--id-prefix`-scoped, with their `trace_sessions`
  rows created

## ClickHouse determinism rules (the hard-won part)

ReplacingMergeTree dedups by the full ORDER BY tuple, so **any value that
lands in an ORDER BY key must not come from the sequential rng stream or
the wall clock** — otherwise re-runs silently duplicate rows and
`uniqExact` readbacks cannot see it. Concretely:

- time anchors come from `utcDayStartMs()` (UTC midnight, computed in TS —
  ClickHouse's `today()` is server-timezone)
- the bulk SQL may end at seed time (`endSeconds`, used by `many-traces`) only by compressing the anchor day's rows into midnight..now, with the anchor at midnight in the ClickHouse server timezone (`serverTimezone()`, not UTC): each row's server-local date stays fixed, so `toDate(...)` keys survive same-day re-runs
- per-row variation comes from the stateless `jitter(seed, index, max)`
  (scenarios) or salted `xxHash32(number)` columns (bulk SQL); wrap hash
  inputs in `toUInt64` — xxHash32 hashes the binary representation, and a
  type-narrowing modulo silently changes the hash of the same value
- the sequential `Rng` stream is fine for anything NOT in an ORDER BY key
  (names, payload contents, usage numbers)

Relevant ORDER BY keys: v3 observations sort on `type`; all v3 tables sort
on `toDate(...)`-style time keys; `events_full` sorts on microsecond
`start_time`.

## v3 + v4

`--v4` mirrors every observation into `events_full` following the canonical
mapping in `clickhouse/scripts/dev-tables.sh`: one synthetic trace span per
trace (`span_id = 't-<traceId>'`, `parent_span_id = ''`) carries the
trace-level fields the v4 aggregations read, and root observations hang off
it. `events_core` fills via the materialized view. Facts that matter:

- `events_full` has no `id` column; `span_id` is the row identifier
- the v4 read path is the per-user "V4 preview" sidebar toggle or
  `LANGFUSE_MIGRATION_V4_WRITE_MODE=events_only` server-side; the trace URL
  is identical in both modes
- `many-traces` is deliberately v3-only — its traces correctly show "not
  found" in events-only mode

## Relationship to `pnpm run dx`

The dx flow is unchanged: the CLI is additive and no presets are wired in.
The shared bulk builders that dx's `ch:seed` step uses received the same
integrity fixes (resolvable parents/prompts/scores, deterministic re-runs),
so dx-seeded bulk data is strictly better-shaped than before, at the same
cost.

## Layout

- `cli.ts` — env-precheck bootstrap; `cli-main.ts` — the actual CLI
- `doctor.ts` — stack checks (Postgres, migrations, project, ClickHouse +
  tables + memory pressure, Redis, MinIO, web app), each with a fix command
- `scenarios/` — one file per scenario plus `rng.ts` (Rng/jitter/anchor),
  `payload.ts`, `event-mirror.ts` (v3→v4 mapping), `verify.ts` (readbacks)
- `seed-postgres.ts`, `seed-clickhouse.ts`, `utils/` — the pre-existing dx
  seed path (the bulk builders in `utils/clickhouse-builder.ts` are shared;
  `seed-clickhouse.ts` also runs the `gateway-budgets` scenario)

## What's next (deliberately not built yet)

- **Ingestion API writer**: build trace and observation data as public
  ingestion batches against a target URL, with batch limits and `--wait`
  readback — the same command would then emulate realistic ingestion against
  local web+worker or staging.
- **dx presets**: a `scenarios/presets.ts` invoked from the examples seed,
  selected via `LANGFUSE_SEED_PRESET`, to give default dx data more variety
  without flags or interactivity.
- More scenarios as needs surface: a score zoo is still blocked on the
  insert schema's non-nullable `value` for TEXT scores, and deliberate
  orphan shapes behind explicit flags are not built. Annotation queues,
  dataset experiments, and media sessions are registered scenarios.

The original design discussion (registry/profiles/budgets alternatives,
bug-history research) lives in git history: `4b77c8ef7` (first RFC draft)
and this file's own history as `seeder-2-0-rfc.md`.
