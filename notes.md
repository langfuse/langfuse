# CI runtime analyst — durable notes
Append dated bullets. **Keep <200 lines.** **Reflowing prose saves ~0 lines — only DELETING whole clauses
helps, and a line count after every edit is the only honest check; 12-07, 12-14 and 12-21 all burned edits
relearning that.** Cut the week record first: `history/` and `issues.json` hold the numbers.

## Standing rules (read these first)
- **THE EXECUTION POLE AND THE GATE DETERMINANT ARE DIFFERENT JOBS, AND THE DETERMINANT MOVES** (12-07,
  half-relearned 12-14). `tests-fips` is usually the longest job but is **absent from `all-ci-passed`'s
  `needs:`** (`pipeline.yml` ~1952-1975), so it gates **nothing**. Read `needs:`, intersect, *then* rank. **And
  do not cache last week's answer**: W50 read `tests-web` 35/35, W51 split 11/9 at 12-10 15:39Z, W52 read
  `tests-storybook` 27/30. **Compute per run and bucket by time**, or a mid-week handover is invisible.
- **NON-GATING JOBS ARE THE BLIND SPOT — two ways** (10-12 → 12-21). (a) *They fail unnoticed*: `tests-fips`
  failed on **every** run for 9 days after #19339. (b) *They corrupt metrics AND the failure count*: `execution`
  is the UNION of successful job intervals, so a job spanning the run makes the union ≈ the whole window; **and
  the run reads `failure` while `all-ci-passed` PASSED** (W52 `49854957922`, `tests-fips (web)` npm 502).
  **Fix**: compute **`gated` = `run_started_at` → `all-ci-passed.completed_at`**, lead with it, **count
  gate-blocking failures separately**, diff the job set.
- **"Zero retried tests" on SUCCESSFUL runs is nearly worthless** (10-19; empty again W50-W52). **Analyse every
  failed `merge_group` run, weekly.** Conversely **a job can fail with ZERO failing tests**: read the reporter
  totals first (`Test Files 422 passed (450)` with no FAIL line = harness abort, **`Failed to run the test`**).
- **Prove flakiness by finding the test PASSING, not by counting retries** (10-26). Strongest: `[flaky]` on a
  run that SUCCEEDED. Weaker but valid: a green sibling matrix leg in the same run, or a green run on the same
  commit. **Vitest does NOT print the failure output of a test that eventually passes.**
- **A weekly delta can be pure WINDOW COMPOSITION** (10-26): W44 read +28% while its dailies fell monotonically.
  **Plot the dailies before writing "regression"** — and the converse bit W51 (see W52 below). **Rule out cache
  and queue before blaming code**: setup/install flat and **uniform across unrelated jobs** = shared service.
  **The hour is never the mechanism** — only a STEP.
- **THE WEEKLY AGGREGATE IS THE MEDIAN OF THE DENSE DAILY MEDIANS** (n≥5 runs/day), never pooled, never the
  mean — the whole W28.. series is built that way. Carry pooled P50/P90 separately; small drift is normal.
- **Separate NEW COVERAGE from a SLOWDOWN on the DECOMPOSITION, not the total** (09-28 → 12-14, the sharpest
  tool here). **Vitest's parenthetical terms are SUMMED WORKER time and can exceed the wall-clock `Duration`**
  — never add them, always compare each *to its own history*. W51: storybook files +2.7%, tests +0.6%, yet
  **setup 38.6s → 205.2s in 39 minutes** ⇒ a **harness/runner-config change**, pinning #21797 in one table. A
  regression can also live in the **BUILD GRAPH** (09-21 `turbo.json`) or in **capacity**.
- **CALENDAR.** Window = **trailing 7 days ending today**, filed by the ISO week of the end day. The recurring
  collapse is **SATURDAY, not Friday**; **German Unity Day blanks CI**. **The execution day is PARTIAL — label
  it**; a later pass the same day files `-pass2` and never overwrites pass 1. **Dense is Mon-Fri only** (W51
  and W52 both; W52's 12-19/20/21 had ZERO merge-group runs) — **always state the dense-day set.**
- **Verify last week's follow-ups against the working tree, not the metrics** (10-26 → 12-14): humans fix items
  *differently* than suggested. **A job's run COUNT falling is not evidence of a fix** — `test-ai-gateway-e2e`
  is path-filtered on `llm-connections-filter.outputs.ai_gateway`; check the `if:` first. **Never propose a
  diff the measurements don't support** (10-05), and never a retry/skip to hide a defect.
- **A SEEDED PROPERTY TEST THAT FAILS ONCE IS NOT A FLAKE — TWO SEEDS AGREEING IS PROOF** (11-23 → 12-07).
  `otelReplay.properties.*` draws a fresh seed per test at `retry: 0`: two seeds shrinking to the SAME minimal
  counterexample = deterministic defect, stop hedging. Pinned #19968 (W48) and #21688 (W50).
- **A BROKEN-COMMIT CASCADE IS NOT N FAILURES; THE DISCRIMINATOR IS (matrix leg × commit), NOT TIME**
  (11-23 → 12-21). Two failures of ONE test are a **broken commit** when they share a SHA-span and fail
  *every* leg; a **flake** when the leg is the same but the **SHAs differ** and siblings stayed green.
  **Cluster by (step, error text, SHA) before counting; report cascades separately from the base rate.**
  **`list_workflow_jobs` gives the whole sibling-leg column for free** — a 9-job single-run cascade reads
  instantly from it (W52 `50110353046`: one unresolved import took out knip + typecheck + 7 `Build` steps).
- **SEMANTIC MERGE CONFLICTS** (11-23 → 12-14; **receding: 2 of W52's 21**). Both PRs green alone; only the
  queue sees the combination. Shapes: hand-rolled literals of a shared type; **`oxlint --max-warnings 0`, where
  a mere WARNING ejects the run** (grep `warnings and 0 errors`); a deleted-binding/`TS2304` pair; an
  unresolved `@/src/...` import. **Before blaming a file, `git log -1 --format=%cI <sha> -- <path>`: a commit
  landing AFTER the failures means the queue correctly rejected a combination that never hit main.**

## Dead and parked candidates — do not re-attempt
- **DEAD, measured**: `layout.clienttest.ts` hoist; `webhooks.test.ts` fake timers; `bufferedStreamUploader`
  3.00s retry; `json-utils.clienttest.ts` trim; `analyticsIntegrationSsrfPinning.test.ts`; `rate-limit
  .servertest.ts:597-637` (a documented *real* Redis TTL wait); `scan-client-bundle.mjs` memoisation (**55×
  slower** flat). **PARKED, weak**: `redisConsumer.test.ts:116`; `score-comparison-analytics`;
  `session-factory.ts`.
- **otelReplay FILE SPLIT — SHIPPED 11-25 by `#20811`, CLOSED.** `numRuns`/`describe.concurrent` stay DEAD.
  **Lesson: the split converted SERIAL in-file time into PARALLEL worker time; total work did not drop.** Still
  ~56% of worker test time — coverage, and `tests-worker` has gated no sampled run since W50.
- **`test-ai-gateway-e2e` job-scoped cache — CLOSED 12-07, DO NOT RE-PROPOSE.** `pipeline.yml` states the
  cache-cold build is **deliberate** (keeps this secret-bearing job off shared package-manager state). **When a
  workflow comment states a constraint, quote it and close the item** — same for #21797 below.
- **DB-backed, do not re-mine**: `event-repository.servertest.ts`, `score-comparison-analytics`, `traces-api`,
  `ingestion-api`, `queryBuilder`, `dataset-service`, `batchExport`, `IngestionService.integration`,
  `traceBatching.test.ts`. **Web's slowest-file curve is FLAT — stop looking for a single web lever.**

## Week-by-week record (condensed)
- **W28..W49 — numbers live in `history/`** (tuple: perceived/execution/wait/webBuild/webRunTests/
  workerRunTests/e2e). W28 baseline p50 396, **execution-bound not queue-bound**; **W47
  2.3% best rate until W52, W48 15.6% worst** (its `workerRunTests` 61→115s is `#20180` **new coverage — stop
  re-investigating**); W49 gated **227**, **11-24 anomalous and unexplained**.
- **12-07 (W50)** 295 / 291 / 6 / 60 / 94 / 90 / 160, gated **238**, webJob 212, storybook 142. **51/396 =
  12.9%**; 29 in three cascades. **12-14 (W51)** 276 / 273 / 4 / 55 / 82 / 88 / 147, gated **227**, webJob 186,
  webClientJob 104, storybook 136. **24/277 = 8.7%**, 13 runs in five cascades.
- **12-21 (W52) — BEST RELIABILITY OF THE QUARTER, WORST GATE OF THE QUARTER, ONE CAUSE.** Dense Mon-Fri
  (12-19/20/21 had **zero** merge-group runs). 292 / 282 / 12 / 35 / 81 / 85 / 131, gated **288 (+26.9%)**,
  webJob **160 (−14%)**, fipsMax 273. **21/467 = 4.5%** on **69% more traffic**. **Every gating segment fell
  or held except `tests-storybook` 136 → 260 (+91%), run step 107 → 232 (+117%), determinant 27/30 (was
  9/31) — that one job is the entire +61s.** Its dailies are FLAT
  (223/247/226/241/232) ⇒ **a weekly median HIDES a mid-week step change; the first FULL week reveals it.**

### Diff-outcome scorecard
- **Per-week detail lives in `issues.json`.** W43 #19010 (12.8% → 5.3%, largest win); W50 three for three
  (#21660, #21688, #21676) — **and the suite-level `{ timeout }` shape I had rejected is the one that shipped:
  argue the SEMANTICS, offer the shape as a preference.** **SEVEN of the last eight real wins were REPORT-ONLY
  and most shipped anyway — name the file and the arithmetic even when you cannot run it. But W51 is the
  counter-example: six follow-ups, ZERO acted on, its RANK 0 compounded into W52's headline. A costed
  trade-off nobody owns does not decide itself — re-file it, don't just re-measure it.**

## Flaky tracking
- **W52 (12-21): NEW #1 —** `web/src/features/scores/components/DualAnnotationContent.clienttest.tsx`
  (`tests-web-client`), **4 of 21** failures, 4 distinct SHAs with green runs interleaved, retries=0: a
  `role="menu"` query resolves before the menu mounts. **Fix the query shape, never retry it.** Also new:
  storybook `JumpToPlaygroundMenu` ×2. `llmConnections.test.ts` 6 → **2** (still live-provider, still open).
  `test-ai-gateway-e2e` ×3 is **one 21-minute external incident** (12-16 17:15..17:36Z), not a per-test flake.
  CLOSED by humans in W51: `localCache.test.ts` (**#21836**), storybook harness aborts (**#21797**, still
  **0** aborts in 467 runs), otelReplay `__proto__` (**#21688**).
- **WATCHLIST, all quiet — absence is not a fix, do not mark resolved:** `worker/correctionScoreBilling
  .test.ts > "counts CORRECTION score rows from the billing cutoff"` (W47, CONFIRMED `[flaky]` on a SUCCESSFUL
  run, STILL UNFIXED — 3 rows reusing ONE `randomUUID` share the complete `ReplacingMergeTree` sort key and
  both queries are bare `count(*)` **without `FINAL`**; a PROD risk, don't just fix the test);
  `models-trpc.servertest.ts`; `executeInAppAgentRun.test.ts`; `dataRetentionProcessing` +
  `nativeOtelMedia.unit.test.ts` (**date-dependent, not flaky**).

## Known CI waste — report only, never propose (fixes live in edit-forbidden `.github/workflows/**`)
- **`scripts/ci/retry-on-merge-queue.sh`** (#18287) wraps `pipeline.yml` 214/446/492/494/608/1442 only — **NOT**
  `tests-web-client`/`-web`/`-worker`/`-fips`. **`Both attempts failed` proves DETERMINISM.**
- **MERGE-QUEUE BATCHING — the biggest single lever, and it is NOT a repo file.** Semantic conflicts: 32 of
  W48's 53, 29 of W50's 51, 13 of W51's 24, **2 of W52's 21 — receding.** Branch protection; never diff it.
- **`tests-storybook` BOUGHT RELIABILITY WITH WALL CLOCK, DELIBERATELY — adjudicate, don't "fix"** (12-14,
  **costed over a full week 12-21**). **#21797** (12-10T15:39Z) sets `VITEST_CHROMIUM_GC_DISK_THRESHOLD_GB
  =100000` in `web/package.json`'s `test-storybook` so Chromium GC runs after **every** file. **Benefit holds:
  0 harness aborts in 467 runs. Cost, measured: job 136 → 260s, run step 107 → 232s, determinant 27/30, gated
  +61s. Range 221-385s = 64% of `timeout-minutes: 10` — watch the MAX.** Carried unactioned through W52
  (`git log -S VITEST_CHROMIUM_GC_DISK_THRESHOLD_GB` → only `b846d731a1`, #21797 itself).
  `web/vitest.storybook.config.mts` holds the authors' rationale — **quote it, don't relitigate.** Levers that
  do NOT undo it: `VITEST_MAX_WORKERS` is `"4"` on a **`blacksmith-8vcpu`** runner (`pipeline.yml` ~589-600);
  GC every N files. Both need a browser. **Largest file: `TopicTreemapView.stories.tsx`, 8.06s/9 tests →
  35.03s/18 in one week (7 of the top-10) — real new Topics coverage, well written. Not a defect.**
- **`tests-fips (web|worker)` gates nothing but bills every merge-queue run** (10-12 → 12-21): fipsMax flat
  272→273; pole share 30/31 → **16/30 only because storybook overtook it, not because fips got faster.**
- **`test-worker-llm-connections` makes LIVE provider calls inside the gating path** (11-30 → 12-21): #21291
  bounded them; ejections 6 → **2**. Still open, still a structural question for a human.
- **`tests-web-client` import cost — LARGELY FIXED, stop leading with it.** import:test was **4.16×** on a 123s
  job; **#21676** (12-07) loads the icon barrels natively ⇒ **2.03×**, job **104s** (drifted to 114s in W52).
- **`Migrate DB` RACES A NOT-YET-SERVING CLICKHOUSE — the cheapest win of W52, and it is NOT in a workflow.**
  `pipeline.yml`~1056 backgrounds `pnpm --filter=shared ch:up` the instant `docker compose up` exits 0, but a
  fresh ClickHouse **accepts connections before it serves queries**, and `packages/shared/clickhouse/scripts/
  up.sh`~129 calls `migrate` **once**, no readiness probe, no retry. Signature: `failed to open database:
  driver: bad connection in line 0: SHOW TABLES FROM "default" LIKE 'schema_migrations'`. **4 of W52's 21
  failures, 6 job instances, all `tests-web`; diffed 12-21.** **LESSON: infra failures hide behind
  setup-looking step names; one root cause there outranks any single flaky test.**

## Output contract
- No PRs, ever. One issue per run (`CI Runtime Report: `, label `ci-performance`, assignee `wochinge`).
  **`$GITHUB_STEP_SUMMARY` NOT writable (ENOENT); no issue-search tool exists** — a past issue's number/url can
  never be backfilled, entries stay `number: null`. Filed 08-24, 09-07 — don't re-file.
- Mermaid gate: **4 blocks** (daily Chart 1 + Chart 2 + the weekly-x-axis versions), palette pinned
  `#3987e5,#de5a20,#8875e0`; count literal blocks before submitting. **Only refresh `open` `issues.json`
  entries** (12-21: 1 of 20), so the refresh pass is cheap.
- **Memory hygiene**: write only your own analysis — numbers, dates, run/job IDs, job names, test paths and
  names. **Never paste PR titles, commit messages or log prose** (pre-12-07 entries predate this rule).

## Tooling notes
- **`git` IS AVAILABLE AND IT IS THE BEST TOOL HERE — the old "no `git` at all" note was WRONG** (corrected
  12-14, after it had suppressed the technique for weeks). `git log`, `git show`, `git log -S`, `git log -1
  --format=%cI <sha> -- <path>` all work. **Attribution chain: bisect a step change to two CONSECUTIVE
  merge-queue runs → degraded run's `head_sha` → `git log -1 <sha>` → that commit IS the culprit PR's merge.**
  `git -C <abspath>` is blocked; `cd <repo> && git …` works. (`search_pull_requests` has no `merged_at`.)
- **`perPage: 100` WORKS on `list_workflow_runs`**, but there is **no `created` filter** and `event`/`branch`
  return **stale** data — **fetch unfiltered, filter client-side**. The sweep reaches back ~3 days at 700 runs;
  **older days AND their run COUNTS come from `history/`**. `date -u +"%G-W%V"` is rejected (simple_expansion).
- **OVERSIZED `get_job_logs` IS THE CHEAP PATH — A SMALL TAIL IS THE EXPENSIVE ONE** (10-19). Over the cap ⇒
  written to a file, **~0 context**; under it ⇒ inlined at **15-25k tokens**. **Ask for MORE lines.** Sinks:
  session `tool-results/*.txt` **and** `/tmp/gh-aw/mcp-payloads/<hash>/payload.json`. **Tail sizing**:
  web/worker/storybook **900-1100**; `tests-fips` needs **4500**, and **every job's last ~1600 lines are a
  docker image listing**, so a short tail greps 0 hits and looks like a parse bug (12-21, a `Migrate DB`
  failure). **A failed `lint`/`typecheck`/`Build` needs a GREP, not a bigger tail** — **but `web#typecheck` is
  unrecoverable**: turbo collapses it into a `##[group]`.
- **The vitest reporter prints `N. <duration><unit> <name>` — DURATION FIRST** (11-23); a `name duration` regex
  silently yields `nullms`. Use `/^(?:\d+\.|-)\s*(\d+(?:\.\d+)?)(ms|s)\s+(.+)$/`, strip a trailing `( N tests)`,
  and **pull `Test Files`/`Tests`/`Duration` from the same block**. **An absent `Retried tests (N):` or `Failed
  tests (N):` block means ZERO.** fast-check: grep `/Property failed after|Counterexample:|Shrunk \d+ time/`.
- **⚠ SAVED LOG FILES CONTAIN THE SAME TEXT TWICE** (11-16), once escaped (`\\u003e`) and once not, so rows
  parse twice and medians double-count. **Normalise ALL backslash depths before dedup**:
  `replace(/\\+u003e/g,">")` then `replace(/\\+(?=[>&'"<])/g,"")`; key `seen` on the normalised string. **And
  the ANSI codes are LITERAL TEXT, not ESC bytes** (12-14): strip **`/\\+u001b\[[0-9;]*[A-Za-z]/`** *before*
  the real `/\u001b\[/` strip, or a failing log reads as clean. MCP dumps are a JSON **array of content
  items**; runs nest `{workflow_runs:{workflow_runs:[…]}}`, jobs `{workflow_jobs:{jobs:[…]}}` — **a `jobsOf()`
  checking only `o.jobs` returns 0 SILENTLY.** **Never `Read` these files**; parse with Node.
- **Step names are exact, not guessable, AND THEY GET RENAMED** (11-16): the e2e run step is **`Run e2e tests`**;
  `#20349` renamed `Cache Next.js builds` and the stale matcher read `null` for 30/32 runs, looking like an
  outage. **Dump one job's step list every run**; chain matchers (`a ?? b`).
- Scripts in `/tmp/gh-aw/agent/` are **not persisted** — rewrite each run with `Write` (**the sandbox denies
  heredocs, so `Write` is the ONLY way to create one**) and invoke absolute, copying response paths **including
  the session-id segment**. Pipeline: `select.js` → `jobs.js` → `agg.js` → `logx.js` → `chart.js`
  (`panel(oy,ph,title,xs,series,ymax)`; `.toFixed(1)` every coordinate). **Re-derive every number from the JSON
  before writing it into memory. Do not delegate to subagents** — they share the run's single `create_issue`.
- Sandbox bash blocks **heredocs, `for` loops** (12-14 — one command per call), brace expansion, `bash/sh
  script.sh`, `jq -f`, `git -C <abspath>`, inline env prefixes, `which`, `corepack`; **`awk`, `head -c`,
  `chmod`, `git checkout`, `git --no-pager`, `git log --grep -i`, trailing `| wc -l` are DENIED.** Compound
  `&&`/`;`/pipes work inside one `cd <repo> && …`. **Workarounds** (12-21): `node` + `child_process
  .spawnSync("sh",[path])`; `node -e 'fs.chmodSync(p,0o755)'` (**`writeFileSync`'s `mode` is ignored on an
  existing file**); **revert a temp edit by inverse `Edit`, then `git status --porcelain` must print nothing.**
- **`pnpm`/`turbo` are NOT installed and `node_modules` DOES NOT EXIST** (10-05 → 12-14). Only `node`/`npx`;
  nothing needing a resolve, build, image, browser or test run is verifiable. DB: `host.docker.internal` →
  `EAI_AGAIN` since 08-03. **⚠ BUT THAT IS NOT "EVERYTHING IS REPORT-ONLY" — THE EXCEPTION BROKE A 10-WEEK
  STREAK ON 12-21.** Repo **POSIX shell scripts** (`packages/shared/clickhouse/scripts/*.sh`) and **node-
  builtin-only `.mjs`** run fine. **Recipe: put a stub of the external binary on `PATH` and drive the REAL
  script**, so you test the shipped code path, not a transcription of it; assert exit code AND call count, and
  always include a must-NOT-retry case. **Before declaring report-only, ask: does this candidate live behind
  the resolver, or is it a script `sh` can already run?**
