# CI runtime analyst — durable notes
Append dated bullets. **Keep ~240 lines** (242 on 12-07, after cutting 21). **Reflowing prose saves ~1 line
per edit — only DELETING or MERGING whole bullets helps; 12-07 burned eight edits relearning that.** Cut the
week record first: `history/*.json` and `issues.json` hold every number, only the *lesson* lives here.

## Standing rules (read these first)
- **THE EXECUTION POLE AND THE GATE DETERMINANT ARE DIFFERENT JOBS — CHECK THE `needs:` LIST** (NEW 12-07, the
  single most expensive mistake available). `tests-fips (worker)` was the longest job in **34 of 35** W50 runs,
  so it *looks* like the pole — but `tests-fips` is **absent from `all-ci-passed`'s `needs:`**
  (`pipeline.yml` 1900-1926), so it gates **nothing** and shortening it would buy **zero**. The real gate
  determinant is "last **gating** job to finish before `all-ci-passed` started": `tests-web (*)` in **35/35**
  (W49: 18/32 and five other jobs). **Read the `needs:` list every week, intersect it with the job set, and
  only then rank.** Same trap as W49's "a job that is simply LAST gets no credit for getting shorter".
- **NON-GATING JOBS ARE THE BLIND SPOT — two ways** (10-12 → 11-30). (a) *They fail unnoticed*: `tests-fips`
  failed on **every** run for 9 days after #19339; `tests-fips (web)` still fails on days where every non-FIPS
  leg is green (7 of W50's 51). (b) *They corrupt the metrics*: `execution` is the UNION of successful job
  intervals, so a job spanning the run makes the union ≈ the whole window and `runnerWait` "falls" with no
  queue change — and the run reads `failure` while `all-ci-passed` PASSED. **Fix**: compute **`gated` =
  `run_started_at` → `all-ci-passed.completed_at`**, lead with it, and diff the job-name set weekly.
- **"Zero retried tests" on SUCCESSFUL runs is nearly worthless** (10-19; empty again in W50 — zero `Retried`
  and zero `Flaky` blocks anywhere, every `Failed tests` entry `retries=0`). **Analyse every failed
  `merge_group` run, weekly**, and say which population a flake claim rests on. Conversely **a job can fail
  with ZERO failing tests**: read the reporter totals before attributing a failure to a test (W50: a storybook
  run printed only `Test Files 422 passed (450)` with no FAIL line = browser/runner crash).
- **Prove flakiness by finding the test PASSING, not by counting retries** (10-26). Strongest: the reporter
  prints **`[flaky]` on a run that SUCCEEDED**. Weaker but valid: a retries=3 failure vs a healthy run the
  same week; or the test passing in every sampled successful run of the same job. **Vitest does NOT print the
  failure output of a test that eventually passes** — the reporter block is the ONLY evidence.
- **A weekly delta can be pure WINDOW COMPOSITION** (10-26): W44 read +28% on perceived, yet its daily medians
  fell monotonically and ended *below* W43's aggregate. **Plot the dailies before writing "regression" — and
  never build a pre/post split across an anomalous day** (W49's 11-24 alone turns a −30s win into −88s; and
  W49's *aggregate* 227 is depressed by that same day, so W50's "+4.8%" is ≈+11% against W49's clean days —
  **say which baseline you used**). **Rule out cache and queue before blaming code**: `runnerWait` + `install
  dependencies` + Turbo cache setup flat and **uniform across unrelated jobs** = shared service. **And the
  hour is never the mechanism** — only a STEP duration explains a shift.
- **THE WEEKLY AGGREGATE IS THE MEDIAN OF THE DENSE DAILY MEDIANS** (n≥5 runs/day), never the pooled median
  and never the mean — the whole W28.. series is built that way and switching silently breaks it. Also carry
  the pooled P50/P75/P90 separately; W50 pooled gated P50 234 vs aggregate 238 is normal drift, not an error.
- **Separate NEW COVERAGE from a SLOWDOWN before calling a step a regression** (09-28, again 11-23): pull
  `Test Files`/`Tests`/`Duration` and **divide**. A regression can also live in the **BUILD GRAPH** (09-21:
  `turbo.json`) or in **capacity** (±20-35%; wall-clock down + file durations **up** = parallelism).
- **CALENDAR — do not reintroduce two corrected errors.** (a) The window is **Tue..Mon**, never Mon..Sun;
  file by the ISO week of the end Monday (`2026-W50-1207`). (b) The recurring collapse is **SATURDAY, not
  Friday**: Sat/Sun are structurally thin, Friday is not; **German Unity Day blanks CI** (Berlin). **The
  execution day is PARTIAL — label it**; a later pass the same day files `-pass2` and never overwrites pass 1.
  W50 had **zero** `merge_group` runs on 12-05/06/07, so only 5 days were dense — state the dense-day set.
- **Verify last week's follow-ups against the working tree / PR search, not the metrics** (10-26 → 12-07):
  items get fixed by humans, often differently than suggested. Name PR + date; `pull_request_read get_files`
  settles *what* shipped. **Persist per-run arrays, not just medians.** **A job's run COUNT falling is not
  evidence of a fix** — `test-ai-gateway-e2e` went 10/32 → 5/35 purely because it is path-filtered on
  `llm-connections-filter.outputs.ai_gateway`. Check the `if:` before celebrating.
- **Never propose a diff the measurements don't support** (10-05). If the fix can't be verified here, report
  the exact `file:line` and the evidence instead. Never propose a retry/skip to hide a real defect.
- **A SEEDED PROPERTY TEST THAT FAILS ONCE IS NOT A FLAKE — AND TWO SEEDS AGREEING IS PROOF** (11-23 → 12-07,
  now settled). The `otelReplay.properties.*` files draw a fresh `randomInt(2**31)` per test at `retry: 0`, so
  a failure means fast-check **found a counterexample**; the log carries `Property failed after N tests`,
  `{ seed, path }`, `Counterexample: […]`, `Shrunk N times`. **When two independent seeds shrink to the SAME
  minimal counterexample the defect is deterministic — that is conclusive, stop hedging.** W48's pinned a real
  null-deref (#19968). **Read the counterexample before classifying** — and tail deep enough to reach it.
- **A BROKEN-COMMIT CASCADE IS NOT N FAILURES, AND THE DISCRIMINATOR IS (matrix leg × commit), NOT TIME**
  (11-23 → 12-07). Batching turns one bad commit into identical same-minute ejections (W50: 29 of 51 in three
  incidents, one of them 10 runs inside 13 minutes; identical reporter pass counts clinch it). Two failures of
  ONE test are a **broken commit** when they share a SHA-span and fail *every* leg; a **flake** when the leg
  is the same but the **SHAs differ** and siblings stayed green. **Cluster by (step, error text, minute)
  before counting and report cascades separately from the base rate**, or the rate reads as chaos.
  **`list_workflow_jobs` gives you the whole sibling-leg column for free — check it before spending a tail.**
- **SEMANTIC MERGE CONFLICTS ARE THE #1 FAILURE MODE, AND `oxlint --max-warnings 0` IS THE SHARPEST EDGE**
  (11-23, mechanism nailed 12-07). Both PRs are green alone; only the queue sees the combination. Beyond
  hand-rolled object literals of a shared type, the new one: **a mere WARNING ejects the run.** W50's two lint
  cascades (15 of 51 failures, the largest single bucket) were `Found 2 warnings and 0 errors` and `Found 3
  warnings and 0 errors` — one PR added a rule (or removed the last suppressed site), another added a usage.
  **When `lint` is the top failing job, grep for `warnings and 0 errors` before assuming an error.**

## Dead and parked candidates — do not re-attempt
- **DEAD, measured, do not re-open**: `layout.clienttest.ts` hoist; `webhooks.test.ts` fake timers;
  `bufferedStreamUploader.test.ts` 3.00s retry; `json-utils.clienttest.ts` trim; `analyticsIntegrationSsrf
  Pinning.test.ts`; `rate-limit.servertest.ts:597-637` 2.01s ×3 (a documented *real* Redis TTL wait).
  **PARKED, weak**: `redisConsumer.test.ts:116 setTimeout(2000)`; `score-comparison-analytics` batching.
- **otelReplay FILE SPLIT — SHIPPED 11-25 by `#20811`, CLOSED.** `numRuns` and `describe.concurrent` stay DEAD
  (coverage; shared writer singleton). **Lesson: the split converted SERIAL in-file time into PARALLEL worker
  time (`run tests` 125→86s); total work did not drop.** Don't split further — the four otelReplay files are
  still **54% of worker test time** (199.2s of 366.1s in W50), and that is a coverage cost, not waste.
- **`test-ai-gateway-e2e` job-scoped cache — CLOSED 12-07, DO NOT RE-PROPOSE.** `pipeline.yml:1768-1769`
  states the cache-cold build is **deliberate**: 1709-1710/1749-1751 keep this secret-bearing job off shared
  package-manager state. `#20811` halved the job and changed its **gating** cost by nothing (~53s). **When a
  workflow comment states a constraint, quote it and close the item.**
- **`session-factory.ts` migration — CARRIED, unverifiable** (`V4SidebarToggle`/`EventsSearchBarRow` hand-roll
  a `Session`; `policies: Policy[][]` required). Blocked: no `pnpm`/Playwright.
- **DB-backed, do not re-mine**: `event-repository.servertest.ts` (#1 web file, 28.0s in W50),
  `score-comparison-analytics`, `traces-api`, `ingestion-api`, `queryBuilder`, `dataset-service`,
  `batchExport`, `IngestionService.integration`, `traceBatching.test.ts`. **Web's slowest-file curve is FLAT
  — there is no single web lever left; stop looking for one.** **`scan-client-bundle.mjs`**: defect CONFIRMED,
  fix REJECTED (10-05) — memoizing `collectExemptRanges()` is 783× faster on deep chains, **55× slower** flat.

## Week-by-week record (condensed)
Tuple order: perceived / execution / wait / webBuild / webRunTests / workerRunTests / e2e.

- **W28..W48 — numbers live in `history/`.** W28 baseline p50 396 / p90 522, **execution-bound not
  queue-bound** (still true); W44 gated 331 with FIPS silently broken; W45/W46 never analysed; **W47 4/173 =
  2.3%, best rate in the series; W48 53/339 = 15.6%, worst.** W48's `workerRunTests` 61→115s step is `#20180`
  **deliberate new coverage — stop re-investigating.**
- **11-30 (W49) — BEST GATED WEEK ON RECORD.** 4 dense days: 273 / 268 / 6 / 55 / 94 / 102 / 128, gated
  **227**, fipsMax 267; **19 / 283 = 6.7%**, 0 infra, 2 cascades / 8 runs. `workerBuild`/`workerRunTests` are
  `#20811` step-change artefacts (50/125 before 11-25 15:25Z, 26/86 after). **11-24 is anomalous and
  unexplained (gated 281→507, `runnerWait` flat) and it depresses the W49 aggregate.**
- **12-07 (W50, 11-30..12-07) — TIMINGS HELD, RELIABILITY HALVED.** 5 dense days (12-05/06/07 had **0** runs),
  n=7/day: 295 / 291 / 6 / 60 / 94 / 90 / 160, gated **238** (+4.8% vs W49's 227, ≈+11% vs its clean days),
  fipsMax 289, webJob 212, workerJob **157 (−12.3%)**, storybook **142 (+19.3%)**, e2e job **160 (+25.0%)**
  and e2e Build **47 (+67.9%)** — the e2e/storybook moves are the only >10% regressions and neither is on the
  gate. **No sustained intra-week shift**: gated 227/244/238/240/233, max/min 1.075. **51 / 396 = 12.9%**
  (W49 6.7%) on **40% more queue traffic**; 8 infra-only, 2 external-provider, 29 in three cascades.
  **Gate determinant `tests-web (*)` 35/35; execution pole `tests-fips (worker)` 34/35 but it gates nothing.**

### Diff-outcome scorecard
- **Per-week detail lives in `issues.json`.** Headline: W39 delivered (#18012); W43 resolved by a human
  *differently* (#19010, 12.8% → 5.3%, the largest confirmed win); W47 report-only yet delivered in the
  suggested shape (#20349); W48/W49 no diff, and `#20811` still cleared two ledger items at once. **SIX weeks
  running the real win was report-only and FOUR of the six shipped anyway; a PARKED-but-named item is not a
  dead item. Keep naming the file and the arithmetic even when you cannot run it.**
- **W50 — ONE DIFF, the first in six weeks**: `worker/src/__tests__/traceBatchDeleteBatchAction.test.ts`, an
  explicit `30_000` via vitest's **positional** timeout argument. **Shape matters**: the
  `describe(name, options, fn)` form was tried first and rejected because it reindents a ~750-line body and
  prettier would rewrite the whole file — **prefer the positional arg; keep the diff to 2 hunks.** Verified
  structurally only (anchors applied + reverted; vitest `^4.1.12`; the form is already used in-package).
  W49's three resolved follow-ups: Bedrock bounded by #21291, ai-gateway cache closed by-design, otelReplay
  counterexample captured.

## Flaky tracking
- **W50 (12-07): ONE REAL DEFECT, ONE GENUINE TIMEOUT FLAKE.** (a) **NOT A FLAKE** —
  `worker/otelReplay.properties.providers.test.ts > "stores the same row and gives evaluation the same
  observation for the attributes the TypeScript processor reads"` (`numRuns: 64`), seeds **1703431942** and
  **1376565321**, shrunk 7 and 12 times, **both reducing to the same minimal counterexample**: one `ai`-scope
  span whose `langfuse.observation.cost_details` is the JSON string `{"__proto__":0}`. 2 occurrences in W49 =
  **4 known**. **Mechanism located**: the file's own `withoutUnportableText` (L1205-1216) drops `__proto__`
  and calls `.toWellFormed()` — its comment says a `__proto__` key is lost crossing the Rust→JS boundary — but
  it is applied **only** inside `recordEvaluationObservations`; `helpers/otelReplayHarness.ts:111-131`
  `comparableOtelReplayRows` strips only the three clock fields, so the **stored-row** comparison (L1229/1257)
  still sees it. **The asymmetry IS the finding** — but whether the kernel should carry `__proto__` is a
  product call, so report it, don't diff it. (b) `traceBatchDeleteBatchAction.test.ts` timed out at 5003ms and
  5006ms against the default 5000ms while medianing 3.07s — the W50 diff. (c) Storybook: three *different*
  stories once each ⇒ **FILE/suite-level, name the file**.
- **WATCHLIST, all quiet — absence is not a fix, do not mark resolved:** `worker/correctionScoreBilling
  .test.ts > "counts CORRECTION score rows from the billing cutoff"` (W47, CONFIRMED `[flaky]` on a SUCCESSFUL
  run, STILL UNFIXED — 3 rows reusing ONE `randomUUID` share the complete `ReplacingMergeTree` sort key and
  both billing queries are bare `count(*)` **without `FINAL`**; a PROD risk, don't just fix the test);
  `models-trpc.servertest.ts` "usage keys contain dots" (W49, did not recur); `executeInAppAgentRun.test.ts`
  "passes repository skills…" (retries=3 exhausted 11-12); `dataRetentionProcessing.test.ts` Asia/Tokyo +
  `nativeOtelMedia.unit.test.ts` (a timezone test failing on one date is **date-dependent, not flaky**).
  **STILL UNKNOWN:** `web/src/__e2e__/app-shell-overflow.spec.ts` is Playwright, invisible to vitest sampling.

## Known CI waste — report only, never propose (fixes live in edit-forbidden `.github/workflows/**`)
- **`scripts/ci/retry-on-merge-queue.sh`** (#18287, 10-15 — changes flake semantics mid-history) wraps
  `pipeline.yml` 214/446/492/494/608/1442 only — **NOT** `tests-web-client`/`-web`/`-worker`/`-fips` or
  `e2e-server-tests`. `merge_group` only; no retry at exit ≥ 128. **`Both attempts failed` proves DETERMINISM.**
- **MERGE-QUEUE BATCHING — the biggest single lever, and it is NOT a repo file (11-23, re-confirmed 12-07).**
  Semantic conflicts caused 32 of W48's 53 and 29 of W50's 51. Batch size 1 for typecheck/lint-sensitive
  changes, or rebasing entries on the queue head, catches every one. Branch-protection setting — never try to
  diff it. **Three weeks of data now say the same thing; keep restating it, briefly.**
- **`tests-fips (web|worker)` gates nothing but bills every merge-queue run** (10-12 → 12-07): longest job in
  34/35 W50 runs, fipsMax 289 ≈ execution 291, **and absent from `all-ci-passed`'s `needs:`**. W44's argument
  for gating it is weaker now the breakage is fixed. **Its toolchain broke on a base-image change twice,
  REPAIRED (11-16)** — `scripts/ci/fips-tests.sh:28-31` is the guard.
- **`test-worker-llm-connections` makes LIVE third-party provider calls inside the gating path** (11-30,
  improved 12-07): #21291 bounded them and W49's 3 Bedrock ejections became **1** (GoogleAIStudio, 20002ms);
  `test-ai-gateway-e2e` still carries one live `openai.gatewaye2e.ts` ejection. **Still someone else's uptime
  inside the gate, just less of it.**
- **Storybook shard — TWO separate costs, still never measured, AND NOW GROWING.** 422 files/2327 tests
  (11-30) → **450/2464 (12-03)** in four days; job 119→142s. `setup` ≈45% of duration (browser-mode module
  init, ~91ms/file). **That is NOT the `beforeEach`**: `web/.storybook/vitest.setup.ts:11-13` registers a
  global `beforeEach` calling `commands.resetStorybookPointer()`, a browser→Node round trip **per test**,
  which lands in `tests`. Fixing either needs a Playwright browser. Not on the critical path.
- **`tests-web-client` is import-bound, not test-bound** (NEW 12-07, best unclaimed lever): Duration 97.4s =
  transform 55.6 + setup 19.2 + **import 342.0** + environment 80.6 vs **tests 82.2** — a **4.16×**
  import:test ratio (web 1.74×, worker 0.64×), on a 123s job, and `tests-web*` IS the gate determinant. Needs
  a real install to attribute (module graph / per-file `environment`). **Name it every week.**

## Output contract
- No PRs, ever. One issue per run (`CI Runtime Report: `, label `ci-performance`, assignee `wochinge`).
  `issues.json` supersedes `prs.json` (kept, empty). **`$GITHUB_STEP_SUMMARY` is NOT writable** (ENOENT).
- **No issue-search tool exists** — GitHub MCP offers only `actions_*`/`get_job_logs` + PR readers, so a past
  issue's number/url can never be backfilled; entries stay `number: null`. Filed 08-24, 09-07 — don't re-file.
- Mermaid gate: **4 blocks** (daily Chart 1 + Chart 2, plus the weekly-x-axis versions), palette pinned
  `#3987e5,#de5a20,#8875e0`; count the literal blocks before submitting. `issues.json` entries carry a
  `status` (`open`/`closed-stale`/`closed-delivered`/`superseded-by-<date>`) — **only refresh `open` ones**
  (12-07: 1 open, 17 closed), so the refresh pass is cheap. **Classification gap**: `run SQL-equivalence
  tests` (`tests-shared`) is absent from the prompt's failing-step table — it is a **test** step.
- **Memory hygiene**: write only your own analysis — numbers, dates, run/job IDs, job names, test paths and
  test names. **Never paste PR titles, commit messages or log prose** (pre-12-07 entries predate this rule).

## Tooling notes
- **Compute the ISO week label, don't assume it** (`-partial-<MMDD>`/`-pass2` when incomplete or colliding);
  `date -u +"%G-W%V"` is rejected (simple_expansion). **`perPage: 100` WORKS on `list_workflow_runs`**, but
  there is **no `created` filter** and `event`/`branch` return **stale** data — **fetch unfiltered, filter
  client-side**. The sweep reaches back ~3 days at 700 runs; **older days AND their run COUNTS come from
  `history/`**. **`search_pull_requests` has NO `merged_at` field** (schema error) — ask for `closed_at`;
  this workflow has **no `git` subcommand at all**.
- **OVERSIZED `get_job_logs` IS THE CHEAP PATH — AND A SMALL TAIL IS THE EXPENSIVE ONE** (10-19, proved hard
  11-30). Over the cap ⇒ written to a file, **~0 context**. Under it ⇒ inlined at **15-25k tokens**. **So ask
  for MORE lines, not fewer.** Two sinks: the session `tool-results/*.txt` dir **and**
  `/tmp/gh-aw/mcp-payloads/<hash>/payload.json` — same parse shape, read whichever the result names. **Tail
  sizing**: web/worker/storybook **900-1100**; `tests-fips` needs **4500** (its last 1600 lines are 100%
  docker listing, so a 1600 tail greps 0 hits and looks like a parse bug). **A failed `lint`/`typecheck`/
  `Build` needs a GREP, not a bigger tail** (`/error TS\d+|##\[error\]|warnings and 0 errors/`) — **but
  `web#typecheck` is unrecoverable either way**: turbo collapses the diagnostic into a `##[group]` and the
  tail shows only `Failed: web#typecheck`. **Accept the job-level attribution and move on.**
- **The vitest reporter prints `N. <duration><unit> <name>` — DURATION FIRST** (11-23); a `name duration`
  regex silently yields `nullms`. Use `/^(?:\d+\.|-)\s*(\d+(?:\.\d+)?)(ms|s)\s+(.+)$/`, strip a trailing
  `( N tests)` off the file name, and **pull the `Test Files`/`Tests`/`Duration` totals from the same block**.
  **An absent `Retried tests (N):` or `Failed tests (N):` block means ZERO** — but strip ANSI
  (`\u001b\[[0-9;]*m`) first or every header misses. For fast-check grep
  `/Property failed after|Counterexample:|Shrunk \d+ time|^\s*seed:/` with a **±1/+6 line window** — a wider
  net drags in ClickhouseWriter info lines and buries the counterexample.
- **⚠ SAVED LOG FILES CONTAIN THE SAME TEXT TWICE** (11-16), once escaped (`\\u003e`) and once not, so every
  reporter row parses twice and medians silently double-count. **Normalise ALL backslash depths before dedup**:
  `replace(/\\+u003e/g,">")` then `replace(/\\+(?=[>&'"<])/g,"")`; key `seen` on the normalised string. Prefer
  `structuredContent.logs_content` when present. MCP dumps are a JSON **array of content items** (payload =
  first `.text` >200 chars parsing as JSON); runs nest `{workflow_runs:{workflow_runs:[…]}}`, jobs
  `{workflow_jobs:{jobs:[…]}}` — **a `jobsOf()` checking only `o.jobs` returns 0 SILENTLY and reads like an
  empty week.** **Never `Read` these files**; parse with Node, not Python.
- **Step names are exact, not guessable, AND THEY GET RENAMED** (11-16, bitten again 11-23): the e2e job's run
  step is **`Run e2e tests`**, not `run tests`. `#20349` renamed `Cache Next.js builds` → **`Restore Next.js
  build cache`** and the stale matcher returned `null` for 30/32 runs — which reads like an outage.
  **Dump one job's step list every run**; keep matchers as a fallback chain (`stepSec(a) ?? stepSec(b)`).
- Scripts in `/tmp/gh-aw/agent/` are **not persisted** — rewrite each run with `Write`, never into the repo,
  and invoke absolute (copy response paths **including the session-id segment**, else ENOENT). Pipeline that
  works: `select.js` → `jobs.js` → `metrics.js` (record `pole`/`gateEnd` per run) → `classify.js`,
  `reporter.js`, `ce.js`, `svg.js`, `hist.js`, `ledger.js`. **Re-derive every number from the JSON before
  writing it into memory** (hand-transcribing produced 4 wrong rows on 11-30). **Do not delegate extraction
  to subagents**: they share safe-outputs and can consume the run's single `create_issue`.
- Sandbox bash blocks **heredocs**, brace expansion, `bash script.sh`, `jq -f`, `git -C <abspath>`, inline env
  prefixes, `which`, `corepack`, bare `npm --version`; **`awk` and `head -c` are DENIED by the permission mode
  — use `node -e` or `Read`'s offset/limit.** Compound `&&`/`;`/pipes DO work inside one `cd <repo> && …`.
- **`pnpm`/`turbo` are NOT installed and `node_modules` DOES NOT EXIST** (10-05 → 12-07). **Cheapest proof,
  costs no denied command: `Glob` for `node_modules/.bin/vitest` and `web/node_modules/**` — both empty.**
  Only `node`/`npx`. Nothing needing a resolve, build, image, browser or test run is verifiable — derive
  statically and say so; dependency-free logic CAN be benchmarked. `turbo.json` is JSONC: strip `//`.
  **This is why product-code fixes never ship as diffs.** DB: `host.docker.internal` → `EAI_AGAIN` since
  08-03 — don't re-attempt until github/gh-aw#52140 or github/gh-aw-firewall#7268 closes.
- `.svg` files DO persist (`charts/` holds 20). Generator: reusable `panel(oy, ph, title, xs, series, ymax)` —
  **parameterise `ymax`** (hardcoding overflowed once), `null` days bridged by a dashed segment, `.toFixed(1)`
  every coordinate (raw floats emit `62.400000000006`), `&amp;`/`&lt;`-escape labels.
