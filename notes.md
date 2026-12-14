# CI runtime analyst — durable notes
Append dated bullets. **Keep <200 lines** (199 on 12-14, after cutting 43). **Reflowing prose saves ~0 lines —
only DELETING whole clauses helps, and `wc -l` after every edit is the only honest check; 12-07 and 12-14 both
burned many edits relearning that.** Cut the week record first: `history/` and `issues.json` hold the numbers.

## Standing rules (read these first)
- **THE EXECUTION POLE AND THE GATE DETERMINANT ARE DIFFERENT JOBS, AND THE DETERMINANT MOVES** (12-07,
  half-relearned 12-14). `tests-fips (worker)` is the longest job in ~34/35 runs weekly but is **absent from
  `all-ci-passed`'s `needs:`** (`pipeline.yml` ~1952-1975), so it gates **nothing**. Read `needs:`, intersect
  with the job set, *then* rank. **And do not cache last week's answer**: W50 read `tests-web` **35/35**; W51
  read 11 `tests-web` / 9 `tests-storybook` — a clean 11/11 → 9/10 split at 12-10 15:39Z. **Compute it per run
  and bucket by time, not by week**, or a mid-week handover is invisible.
- **NON-GATING JOBS ARE THE BLIND SPOT — two ways** (10-12 → 11-30). (a) *They fail unnoticed*: `tests-fips`
  failed on **every** run for 9 days after #19339. (b) *They corrupt the metrics*: `execution` is the UNION of
  successful job intervals, so a job spanning the run makes the union ≈ the whole window and `runnerWait`
  "falls" with no queue change — and the run reads `failure` while `all-ci-passed` PASSED. **Fix**: compute
  **`gated` = `run_started_at` → `all-ci-passed.completed_at`**, lead with it, and diff the job set weekly.
- **"Zero retried tests" on SUCCESSFUL runs is nearly worthless** (10-19; empty again in W50 **and W51**).
  **Analyse every failed `merge_group` run, weekly**, and say which population a flake claim rests on.
  Conversely **a job can fail with ZERO failing tests**: read the reporter totals first (storybook printed
  `Test Files 422 passed (450)` with no FAIL line = harness abort, marker **`Error: Failed to run the test`**).
- **Prove flakiness by finding the test PASSING, not by counting retries** (10-26). Strongest: `[flaky]` on a
  run that SUCCEEDED. Weaker but valid: a green sibling matrix leg in the same run, or a green run on the same
  commit. **Vitest does NOT print the failure output of a test that eventually passes.**
- **A weekly delta can be pure WINDOW COMPOSITION** (10-26): W44 read +28% on perceived, yet its daily medians
  fell monotonically and ended *below* W43's aggregate. **Plot the dailies before writing "regression", and
  never split pre/post across an anomalous day.** **Rule out cache and queue before blaming code**: setup/install
  flat and **uniform across unrelated jobs** = shared service. **The hour is never the mechanism** — only a STEP.
- **THE WEEKLY AGGREGATE IS THE MEDIAN OF THE DENSE DAILY MEDIANS** (n≥5 runs/day), never pooled and never the
  mean — the whole W28.. series is built that way. Carry pooled P50/P90 separately; W51 pooled gated P50 226 vs
  aggregate 227 is normal drift, not an error.
- **Separate NEW COVERAGE from a SLOWDOWN, and do it on the DECOMPOSITION, not the total** (09-28 → 12-14, the
  week's sharpest tool). Vitest prints `Duration 260.0s (transform 180.6s, setup 205.2s, import 311.3s, …)`:
  **the parenthetical terms are SUMMED WORKER time and can exceed the wall-clock `Duration`** — never add them,
  always compare each *to its own history*. W51: storybook files +2.7% and tests +0.6% while **setup went
  38.6s → 205.2s in 39 minutes**. Coverage cannot move setup 5× — that shape means a **harness or runner-config
  change**, and it pinned #21797 in one table. A regression can also live in the **BUILD GRAPH** (09-21
  `turbo.json`) or in **capacity** (wall-clock down + file durations up = parallelism).
- **CALENDAR.** The window is the **trailing 7 days ending today**, filed by the ISO week of the end day
  (`2026-W51-1214`). The recurring collapse is **SATURDAY, not Friday**; **German Unity Day blanks CI**.
  **The execution day is PARTIAL — label it**; a later pass the same day files `-pass2` and never overwrites
  pass 1. W51 was dense only Mon-Fri (12-12 had 1 run, 12-13/14 zero) — **state the dense-day set**.
- **Verify last week's follow-ups against the working tree, not the metrics** (10-26 → 12-14): items get fixed
  by humans, often *differently* than suggested. **A job's run COUNT falling is not evidence of a fix** —
  `test-ai-gateway-e2e` is path-filtered on `llm-connections-filter.outputs.ai_gateway`; check the `if:` first.
  **Never propose a diff the measurements don't support** (10-05), and never a retry/skip to hide a defect.
- **A SEEDED PROPERTY TEST THAT FAILS ONCE IS NOT A FLAKE — AND TWO SEEDS AGREEING IS PROOF** (11-23 → 12-07,
  settled). `otelReplay.properties.*` draws a fresh `randomInt(2**31)` per test at `retry: 0`, so a failure
  means fast-check **found a counterexample** (`Property failed after N tests`, `{ seed, path }`,
  `Counterexample:`, `Shrunk N times`). **Two seeds shrinking to the SAME minimal counterexample = determin-
  istic defect; stop hedging.** W48's pinned #19968, W50's pinned #21688.
- **A BROKEN-COMMIT CASCADE IS NOT N FAILURES, AND THE DISCRIMINATOR IS (matrix leg × commit), NOT TIME**
  (11-23 → 12-14). Batching turns one bad commit into identical same-minute ejections (W50: 29 of 51 in three
  incidents; W51: 13 of 24 in five). Two failures of ONE test are a **broken commit** when they share a
  SHA-span and fail *every* leg; a **flake** when the leg is the same but the **SHAs differ** and siblings
  stayed green. **Cluster by (step, error text, minute) before counting, and report cascades separately from
  the base rate.** **`list_workflow_jobs` gives the whole sibling-leg column for free.**
- **SEMANTIC MERGE CONFLICTS ARE THE #1 FAILURE MODE** (11-23, mechanisms nailed 12-07 and 12-14). Both PRs are
  green alone; only the queue sees the combination. Three confirmed shapes: hand-rolled object literals of a
  shared type; **`oxlint --max-warnings 0`, where a mere WARNING ejects the run** (grep `warnings and 0 errors`
  before assuming an error — 15 of W50's 51); and **a deleted-binding/`TS2304` pair** (W51's `cn` cascade).
  **Before blaming a file, `git log -1 --format=%cI <sha> -- <path>` it: if the only commit to that path that
  day landed AFTER the failures, the queue correctly rejected a combination that never reached main.**

## Dead and parked candidates — do not re-attempt
- **DEAD, measured**: `layout.clienttest.ts` hoist; `webhooks.test.ts` fake timers; `bufferedStreamUploader`
  3.00s retry; `json-utils.clienttest.ts` trim; `analyticsIntegrationSsrfPinning.test.ts`;
  `rate-limit.servertest.ts:597-637` 2.01s ×3 (a documented *real* Redis TTL wait). **PARKED, weak**:
  `redisConsumer.test.ts:116`; `score-comparison-analytics` batching; `session-factory.ts` migration.
- **otelReplay FILE SPLIT — SHIPPED 11-25 by `#20811`, CLOSED.** `numRuns` and `describe.concurrent` stay DEAD
  (coverage; shared writer singleton). **Lesson: the split converted SERIAL in-file time into PARALLEL worker
  time; total work did not drop.** Still **~56% of worker test time** (205s in W51) — coverage, not waste.
- **`test-ai-gateway-e2e` job-scoped cache — CLOSED 12-07, DO NOT RE-PROPOSE.** `pipeline.yml` states the
  cache-cold build is **deliberate** (keeps this secret-bearing job off shared package-manager state). **When a
  workflow comment states a constraint, quote it and close the item** — same for #21797 below.
- **DB-backed, do not re-mine**: `event-repository.servertest.ts`, `score-comparison-analytics`, `traces-api`,
  `ingestion-api`, `queryBuilder`, `dataset-service`, `batchExport`, `IngestionService.integration`,
  `traceBatching.test.ts`. **Web's slowest-file curve is FLAT — stop looking for a single web lever.**
  **`scan-client-bundle.mjs`**: defect CONFIRMED, fix REJECTED (10-05) — memoizing `collectExemptRanges()` is
  783× faster on deep chains but **55× slower** flat.

## Week-by-week record (condensed)
Tuple order: perceived / execution / wait / webBuild / webRunTests / workerRunTests / e2e.
- **W28..W49 — numbers live in `history/`.** W28 baseline p50 396 / p90 522, **execution-bound not
  queue-bound** (still true); **W47 4/173 = 2.3%, best rate; W48 53/339 = 15.6%, worst** (its `workerRunTests`
  61→115s is `#20180` **new coverage — stop re-investigating**); W49 gated **227**, 19/283 = 6.7%, with
  **11-24 anomalous and unexplained** (gated 281→507, `runnerWait` flat).
- **12-07 (W50) — TIMINGS HELD, RELIABILITY HALVED.** 295 / 291 / 6 / 60 / 94 / 90 / 160, gated **238**,
  webJob 212, storybook 142. **51/396 = 12.9%** on 40% more traffic; 8 infra, 29 in three cascades.
- **12-14 (W51) — BOTH AXES IMPROVED; ONE DELIBERATE TRADE-OFF.** 5 dense days (Mon-Fri), 276 / 273 / 4 / 55 /
  82 / 88 / 147, gated **227** (ties the record), webJob 186 (−12.3%), webClientJob **104 (−15.4%)**,
  storybook 136. **24/277 = 8.7%** (from 12.9%), 3 infra-only, 13 runs in five cascades, 6 external-provider.
  **No sustained ≥50% shift on the gated path**; the one step change is storybook, below.

### Diff-outcome scorecard
- **Per-week detail lives in `issues.json`.** W39 delivered (#18012); W43 resolved by a human *differently*
  (#19010, 12.8% → 5.3%, the largest confirmed win); W47 report-only yet delivered in the suggested shape
  (#20349). **SEVEN of the last eight real wins were REPORT-ONLY and most shipped anyway — keep naming the
  file and the arithmetic even when you cannot run it.**
- **W50's diff DELIVERED as `#21660` (12-07T17:05Z) — and the SHAPE I rejected is the shape that shipped.** I
  proposed vitest's **positional** timeout arg on `traceBatchDeleteBatchAction.test.ts`, rejecting
  `describe(name, options, fn)` over reindentation; the human used a **suite-level `{ timeout }`** anyway and
  prettier handled it fine (3.06s, zero timeouts in W51). **Argue the SEMANTICS; offer the shape as a
  preference.** Both other W50 findings landed too (#21688, #21676) — **three for three.**

## Flaky tracking
- **W51 (12-14): ONE OPEN, THREE CLOSED BY HUMANS.** OPEN — `worker/llmConnections.test.ts`, **6 of 24**
  failures, 8 test names over 5 days across **GoogleAIStudio (5) and Bedrock (1)**, retries=0, siblings green
  ⇒ external uptime. CLOSED — `localCache.test.ts > should expire entries after ttl` (**#21836**); storybook
  harness aborts (**#21797**); otelReplay `__proto__` (**#21688**). **WATCH, one occurrence each:**
  `IOPreviewPretty.stories.tsx`, `GatewayRoutesCell.stories.tsx`, `sessions-ui-table.servertest.ts` (fips leg).
- **WATCHLIST, all quiet — absence is not a fix, do not mark resolved:** `worker/correctionScoreBilling
  .test.ts > "counts CORRECTION score rows from the billing cutoff"` (W47, CONFIRMED `[flaky]` on a SUCCESSFUL
  run, STILL UNFIXED — 3 rows reusing ONE `randomUUID` share the complete `ReplacingMergeTree` sort key and
  both queries are bare `count(*)` **without `FINAL`**; a PROD risk, don't just fix the test);
  `models-trpc.servertest.ts`; `executeInAppAgentRun.test.ts`; `dataRetentionProcessing.test.ts` +
  `nativeOtelMedia.unit.test.ts` (**date-dependent, not flaky**).

## Known CI waste — report only, never propose (fixes live in edit-forbidden `.github/workflows/**`)
- **`scripts/ci/retry-on-merge-queue.sh`** (#18287) wraps `pipeline.yml` 214/446/492/494/608/1442 only — **NOT**
  `tests-web-client`/`-web`/`-worker`/`-fips`. `merge_group` only; no retry at exit ≥128. **`Both attempts
  failed` proves DETERMINISM.**
- **MERGE-QUEUE BATCHING — the biggest single lever, and it is NOT a repo file.** Semantic conflicts caused 32
  of W48's 53, 29 of W50's 51, 13 of W51's 24. Batch size 1 for typecheck/lint-sensitive changes, or rebasing
  on the queue head, catches every one. Branch-protection setting — never try to diff it.
- **`tests-storybook` BOUGHT RELIABILITY WITH WALL CLOCK, DELIBERATELY — adjudicate, don't "fix"** (NEW 12-14).
  **#21797** (12-10T15:39Z; first degraded run `48583043426`, last clean `48574836162` 39 min earlier) sets
  `VITEST_CHROMIUM_GC_DISK_THRESHOLD_GB=100000` in `web/package.json`'s `test-storybook` so Chromium GC runs
  after **every** file. **Benefit: 9 harness aborts before, 0 since. Cost: `run Storybook tests` 95-108s →
  190-290s, job 217-326s against `timeout-minutes: 10`, and it took the GATE from `tests-web` in 9 of 10 runs
  since.** `web/vitest.storybook.config.mts` carries the authors' rationale — **quote it, don't relitigate.**
  Levers that do NOT undo it: `VITEST_MAX_WORKERS` is `"4"` on a **`blacksmith-8vcpu`** runner (`pipeline.yml`
  ~589-600); GC every N files. Both need a browser to measure. **Report the arithmetic.**
- **`tests-fips (web|worker)` gates nothing but bills every merge-queue run** (10-12 → 12-14): execution pole in
  30/31 W51 runs, fipsMax 272 ≈ execution 273, **and absent from `all-ci-passed`'s `needs:`**. Its toolchain
  broke on a base-image change twice, REPAIRED 11-16 — `scripts/ci/fips-tests.sh:28-31` is the guard.
- **`test-worker-llm-connections` makes LIVE provider calls inside the gating path** (11-30 → 12-14, the #1
  *open* reliability item): #21291 bounded them; W51 still ejected **6** runs on GoogleAIStudio/Bedrock.
- **`tests-web-client` import cost — LARGELY FIXED, stop leading with it.** import:test was **4.16×** on a 123s
  job; **#21676** (12-07) loads the icon barrels natively ⇒ **2.03×**, job **104s**.

## Output contract
- No PRs, ever. One issue per run (`CI Runtime Report: `, label `ci-performance`, assignee `wochinge`).
  `issues.json` supersedes `prs.json`. **`$GITHUB_STEP_SUMMARY` is NOT writable** (ENOENT). **No issue-search
  tool exists** — GitHub MCP offers only `actions_*`/`get_job_logs` + PR readers, so a past issue's number/url
  can never be backfilled; entries stay `number: null`. Filed 08-24, 09-07 — don't re-file.
- Mermaid gate: **4 blocks** (daily Chart 1 + Chart 2, plus the weekly-x-axis versions), palette pinned
  `#3987e5,#de5a20,#8875e0`; count the literal blocks before submitting. `issues.json` entries carry a `status`
  — **only refresh `open` ones** (12-14: 1 open, 18 closed), so the refresh pass is cheap.
- **Memory hygiene**: write only your own analysis — numbers, dates, run/job IDs, job names, test paths and
  names. **Never paste PR titles, commit messages or log prose** (pre-12-07 entries predate this rule).

## Tooling notes
- **`git` IS AVAILABLE AND IT IS THE BEST TOOL HERE — the old "no `git` subcommand at all" note was WRONG**
  (corrected 12-14, after it had suppressed the technique for weeks). `git log`, `git show`, `git log -S` and
  `git log -1 --format=%cI <sha> -- <path>` all work. **The attribution chain: bisect a step change to two
  CONSECUTIVE merge-queue runs → take the degraded run's `head_sha` → `git log -1 <sha>` → that commit IS the
  merge of the culprit PR.** 12-14 pinned #21797 to a 39-minute interval in two commands, with no PR search.
  `git -C <abspath>` is blocked; `cd <repo> && git …` works. (`search_pull_requests` has no `merged_at`.)
- **`perPage: 100` WORKS on `list_workflow_runs`**, but there is **no `created` filter** and `event`/`branch`
  return **stale** data — **fetch unfiltered, filter client-side**. The sweep reaches back ~3 days at 700 runs;
  **older days AND their run COUNTS come from `history/`**. `date -u +"%G-W%V"` is rejected (simple_expansion).
- **OVERSIZED `get_job_logs` IS THE CHEAP PATH — A SMALL TAIL IS THE EXPENSIVE ONE** (10-19). Over the cap ⇒
  written to a file, **~0 context**; under it ⇒ inlined at **15-25k tokens**. **Ask for MORE lines.** Two
  sinks: the session `tool-results/*.txt` dir **and** `/tmp/gh-aw/mcp-payloads/<hash>/payload.json` — read
  whichever the result names. **Tail sizing**: web/worker/storybook **900-1100**; `tests-fips` needs **4500**
  (its last 1600 lines are docker listing, so a short tail greps 0 hits and looks like a parse bug). **A failed
  `lint`/`typecheck`/`Build` needs a GREP, not a bigger tail** (`/error TS\d+|##\[error\]|warnings and 0
  errors/`) — **but `web#typecheck` is unrecoverable**: turbo collapses it into a `##[group]`.
- **The vitest reporter prints `N. <duration><unit> <name>` — DURATION FIRST** (11-23); a `name duration` regex
  silently yields `nullms`. Use `/^(?:\d+\.|-)\s*(\d+(?:\.\d+)?)(ms|s)\s+(.+)$/`, strip a trailing `( N tests)`,
  and **pull `Test Files`/`Tests`/`Duration` from the same block**. **An absent `Retried tests (N):` or `Failed
  tests (N):` block means ZERO.** fast-check: grep `/Property failed after|Counterexample:|Shrunk \d+ time/`.
- **⚠ SAVED LOG FILES CONTAIN THE SAME TEXT TWICE** (11-16), once escaped (`\\u003e`) and once not, so every
  reporter row parses twice and medians silently double-count. **Normalise ALL backslash depths before dedup**:
  `replace(/\\+u003e/g,">")` then `replace(/\\+(?=[>&'"<])/g,"")`; key `seen` on the normalised string. **And
  the ANSI codes are LITERAL TEXT, not ESC bytes** (12-14, cost an hour of "my regex is broken"): strip
  **`/\\+u001b\[[0-9;]*[A-Za-z]/`** *before* the real `/\u001b\[/` strip, or every `Failed tests (N):` header
  misses and a failing log reads as clean. MCP dumps are a JSON **array of content items**; runs nest
  `{workflow_runs:{workflow_runs:[…]}}`, jobs `{workflow_jobs:{jobs:[…]}}` — **a `jobsOf()` checking only
  `o.jobs` returns 0 SILENTLY and reads like an empty week.** **Never `Read` these files**; parse with Node.
- **Step names are exact, not guessable, AND THEY GET RENAMED** (11-16): the e2e run step is **`Run e2e
  tests`**; `#20349` renamed `Cache Next.js builds` and the stale matcher returned `null` for 30/32 runs,
  reading like an outage. **Dump one job's step list every run**; chain matchers (`a ?? b`).
- Scripts in `/tmp/gh-aw/agent/` are **not persisted** — rewrite each run with `Write` (**the sandbox denies
  heredocs, so `Write` is the ONLY way to create one**) and invoke absolute, copying response paths **including
  the session-id segment**. Pipeline: `select.js` → `jobs.js` → `classify.js` → `logx.js` → `fail.js` →
  `chart.js` (`panel(oy,ph,title,xs,series,ymax)`; parameterise `ymax`, `.toFixed(1)` every coordinate).
  **Re-derive every number from the JSON before writing it into memory** (hand-transcribing produced 4 wrong
  rows on 11-30). **Do not delegate extraction to subagents**: they share safe-outputs and can consume the
  run's single `create_issue`.
- Sandbox bash blocks **heredocs, `for` loops** (12-14 — issue one command per call), brace expansion, `bash
  script.sh`, `jq -f`, `git -C <abspath>`, inline env prefixes, `which`, `corepack`, bare `npm --version`;
  **`awk` and `head -c` are DENIED — use `node -e` or `Read`'s offset/limit.** Compound `&&`/`;`/pipes work
  inside one `cd <repo> && …`.
- **`pnpm`/`turbo` are NOT installed and `node_modules` DOES NOT EXIST** (10-05 → 12-14). **Cheapest proof,
  costs no denied command: `Glob` for `node_modules/.bin/vitest` and `web/node_modules/**` — both empty.** Only
  `node`/`npx`; nothing needing a resolve, build, image, browser or test run is verifiable. **This is why
  product-code fixes ship as report-only.** DB: `host.docker.internal` → `EAI_AGAIN` since 08-03.
