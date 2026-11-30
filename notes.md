# CI runtime analyst — durable notes
Append dated bullets. **Keep under 240 lines** (231 on 11-23; a 200-line target was abandoned). **Reflowing
prose saves ~1 line per edit — only DELETING a whole bullet helps** (11-30: 20 reflows to cut 20 lines). Cut
the week-by-week record first: `history/*.json` holds every number, so only the *lesson* lives here.

## Standing rules (read these first)
- **NON-GATING JOBS ARE THE BLIND SPOT — two ways** (10-12 → 11-30). (a) *They fail unnoticed*: `tests-fips`
  failed on **every** run for 9 days after #19339; in W49 `tests-fips (web)` failed on 3 separate days where
  every non-FIPS leg was green. (b) *They corrupt the metrics*: `execution` is the UNION of successful job
  intervals, so a job spanning the run makes the union ≈ the whole window and `runnerWait` "falls" with no
  queue change — and the run reads `failure` while `all-ci-passed` PASSED. **Fix**: compute **`gated` =
  `run_started_at` → `all-ci-passed.completed_at`**, lead with it, and diff the job-name set weekly.
- **"Zero retried tests" on SUCCESSFUL runs is nearly worthless** (10-19). **Analyse every failed
  `merge_group` run, weekly**, and say which population a flake claim rests on. Conversely **a job can fail
  with ZERO failing tests**: read the reporter totals before attributing a failure to a test.
- **Prove flakiness by finding the test PASSING, not by counting retries** (10-26). Strongest (11-16): the
  reporter prints **`[flaky]` on a run that SUCCEEDED**. Weaker but valid: a retries=3 failure vs a healthy
  run the same week; or the test passing in every sampled successful run of the same job. **Vitest does NOT
  print the failure output of a test that eventually passes** — the reporter block is the ONLY evidence.
- **A weekly delta can be pure WINDOW COMPOSITION** (10-26): W44 read +28% on perceived, yet its daily medians
  fell monotonically and ended *below* W43's aggregate. **Plot the dailies before writing "regression" — and
  never build a pre/post split across an anomalous day** (W49's 11-24 alone turns a −30s win into −88s).
  **Rule out cache and queue before blaming code**: `runnerWait` + `install dependencies` + Turbo cache setup
  flat and **uniform across unrelated jobs** = shared service. **And the hour is never the mechanism** —
  bucketing by start hour finds an effect, but only a STEP duration explains it (11-16 blamed ≥17:00Z for
  gated 357 vs 247; pass 2 saw the same 3.6× e2e `Build` swing inside one 92-minute morning).
- **THE MEDIAN POLE AND THE TAIL POLE ARE DIFFERENT JOBS — AND THE POLE MOVES WHEN YOU FIX IT** (09-11 →
  11-30). `execution − e2e`: 17.8s (W40) → 153.5 (W44) → 78.5 (W47) → 125 (W48) → **268 = `execution` (W49,
  e2e off the envelope entirely)**; redo it **net of non-gating jobs** weekly. Measure the pole by "which
  gating job finished last before `all-ci-passed` started", **split the sample on whether a conditional job
  ran**, and rank by correlation with `gated` — not by how often a job finishes last. **W49 corollary:
  SHORTENING a job that is merely LAST buys nothing** — `test-ai-gateway-e2e` halved, its gating cost did not.
- **Separate NEW COVERAGE from a SLOWDOWN before calling a step a regression** (09-28, again 11-23): pull
  `Test Files`/`Tests`/`Duration` and **divide**. **A regression can also live in the BUILD GRAPH** (09-21):
  read `turbo.json` overrides and the selected package set. **A capacity change swings these 20-35% on its
  own** — wall-clock down + file durations **up** = parallelism.
- **CALENDAR — do not reintroduce two corrected errors.** (a) The window is **Tue..Mon**, never Mon..Sun;
  file by the ISO week of the end Monday (`2026-W48-1123`). (b) The recurring collapse is **SATURDAY, not
  Friday**: 09-19, 09-26, 10-17, 10-24 are Saturdays, **Sat 11-14 = 0 runs vs Fri 11-13 = 44**. Sat/Sun are
  structurally thin, Friday is not; **German Unity Day blanks CI** (Berlin). **The execution day is PARTIAL —
  label it**; a later pass the same day files `-pass2` and never overwrites pass 1.
- **Verify last week's follow-ups against the working tree / PR search, not the metrics** (10-26 → 11-30):
  W43's, W44's, W47's and W48's items were all fixed by humans, several differently than suggested. Name PR +
  date; `pull_request_read get_files` settles *what* shipped. **Persist per-run arrays, not just medians.**
- **Never propose a diff the measurements don't support** (10-05). If the fix can't be verified here, report
  the exact `file:line` and the evidence instead. Never propose a retry/skip to hide a real defect.
- **A SEEDED PROPERTY TEST THAT FAILS ONCE IS NOT A FLAKE** (11-23, again 11-30). The `otelReplay.properties.*`
  files draw a fresh `randomInt(2**31)` per test at `retry: 0`, so a failure means fast-check **found a
  counterexample** — the log carries `Property failed after N tests`, `{ seed, path }`, `Counterexample: […]`.
  W48's pinned a real null-deref in `isCodexShellTool` (`d02b4bd2dd`/#19968, 4 min later). **Read the
  counterexample before classifying** — and tail deep enough to actually reach it.
- **A BROKEN-COMMIT CASCADE IS NOT N FAILURES** (11-23, seen 11-16 too). Merge-queue batching turns one bad
  commit into a run of identical same-minute ejections. **Cluster failures by (step, error text, minute)
  before counting, and report cascades separately from the base rate**, or the rate reads as chaos.
- **CASCADE OR FLAKE? SPLIT ON (matrix leg × commit), NOT ON TIME** (11-30 — the cleanest discriminator found
  so far). Two failures of ONE test are a **broken commit** when they share a SHA-span and fail *every* leg;
  they are a **flake** when the leg is the same but the **SHAs differ** and the sibling legs stayed green.
  W49 gave one of each an hour apart: `models-trpc.servertest.ts` failed `tests-web (mode)` on **two different
  SHAs** while `mode-azure`/`mode-redis-cluster`/`-client`/`fips (web)` passed on both ⇒ flake; `web#typecheck`
  failed 6 runs in 22 minutes ⇒ one cascade. **`list_workflow_jobs` on the failing run gives you the whole
  sibling-leg column for free — check it before spending a log tail.**
- **SEMANTIC MERGE CONFLICTS ARE NOW THE #1 FAILURE MODE — and a recurrence is the signal to act** (11-23).
  Both PRs are green alone; only the queue sees the combination, so no PR CI can catch them. W48 totalled
  **five** cascades / **32 of 53** failures and the 11-20 `policies` break **recurred on 11-23** — *check
  whether a signature fired before, across days.* Mechanism: **hand-rolled object literals of a shared type**.

## Dead and parked candidates — do not re-attempt
- **DEAD, measured, do not re-open**: `layout.clienttest.ts` hoist; `webhooks.test.ts` fake timers;
  `bufferedStreamUploader.test.ts` 3.00s retry; `json-utils.clienttest.ts` trim; `analyticsIntegrationSsrf
  Pinning.test.ts`; `rate-limit.servertest.ts:597-637` 2.01s ×3 (a documented *real* Redis TTL wait).
  **PARKED, weak**: `redisConsumer.test.ts:116 setTimeout(2000)`; `score-comparison-analytics` batching.
- **otelReplay FILE SPLIT — SHIPPED 11-25 by `#20811`, CLOSED.** `numRuns` and `describe.concurrent` stay DEAD
  (coverage; shared writer singleton, per the file's comment ~L2440). A human split the 2368-line file into
  `otelReplay.properties.{providers,sideEffects}.test.ts` + `helpers/otelReplayPropertyFixtures.ts`: worker
  `run tests` **125→86s**, job **219→149s**. **Lesson: the split converted SERIAL in-file time into PARALLEL
  worker time; total work did not drop** (3 files sum to 157.4s in an 83.3s shard). Don't split further —
  `providers` is 61.3s for **3** tests, one test alone 49.7s.
- **`web/src/__tests__/fixtures/session-factory.ts` migration — CARRIED, unverifiable.** Two files still
  hand-roll a `Session` literal (`V4SidebarToggle.stories.tsx`, 7 ejections 11-20/23; `EventsSearchBarRow
  .stories.tsx`); `policies: Policy[][]` is the required field. Blocked: no `pnpm`/Playwright.
- **DB-backed, do not re-mine**: `event-repository.servertest.ts` (#1 web file, **23.0s / 109 tests** in W49),
  `score-comparison-analytics`, `traces-api`, `ingestion-api`, `queryBuilder`, `dataset-service`,
  `batchExport`, `IngestionService.integration`, `traceBatching.test.ts`. **`scan-client-bundle.mjs`** — defect
  CONFIRMED, fix REJECTED (10-05): memoizing `collectExemptRanges()` is 783× faster on deep chains but **55×
  SLOWER** on flat guard lists.

## Week-by-week record (condensed)
Tuple order: perceived / execution / wait / webBuild / webRunTests / workerRunTests / e2e. Weekly aggregate is
the **MEDIAN of the dense daily medians** — never switch to mean, the series would break.

- **W28..W47 — numbers live in `history/`.** W28 baseline p50 396 / p90 522, **execution-bound not
  queue-bound** (still true); **W44** gated 331 with FIPS silently broken; W45/W46 never analysed; **W47**
  gated 256, fipsMax 261, exec−e2e 78.5, **4/173 = 2.3% — the best failure rate in the series.**
- **11-23 (W48) — analysed TWICE; pass 1 at 05:31Z had NO Monday data. Final, 5 dense days:**
  287 / 281 / 6 / 60 / 93 / **61** / 156, gated **279**, fipsMax 278, exec−e2e **125**; **53 / 339 = 15.6%,
  the worst rate in the series** (Monday alone 20/80 = 25%). `workerRunTests` 61 is a **bimodal artefact**
  (57-61s before 11-20 15:51Z, 115-124s after): `d5ab4baca9`/#20180 **deliberate new coverage — stop
  re-investigating.** `ca5d33eb70`/#20349 delivered W47's PRIMARY (e2e job 189→156), moving the pole to aiGw.
- **11-30 (W49, 11-24..11-30) — BEST GATED WEEK ON RECORD, and ONE PR explains it.** 4 dense days:
  273 / 268 / 6 / 55 / 94 / **102** / 128, gated **227** (−18.6% vs W48), fipsMax 267, aiGw job 163;
  **264 / 19 = 6.7%** over 283 runs, **0 infra**, only **2 cascades / 8 runs** (vs 5/32). `workerBuild` 37 and
  `workerRunTests` 102 are **step-change artefacts**: 50/125 before `#20811` (11-25 15:25Z), **26/86 after**.
  **`exec − e2e` COLLAPSED to 268 = `execution`** — e2e no longer touches the envelope; `tests-fips (worker)`
  alone sets it (longest job in **32 of 32**). 11-24 anomalous, unexplained (gated 281→507, `runnerWait` flat).

### Diff-outcome scorecard
- **W39 — DELIVERED** (`cda2fe27b`/#18012). **W43 — RESOLVED BY A HUMAN, differently** (`5e243a26c2`/#19010:
  `SignInPage.tsx:816` `setTimeout` → `autoFocus`; failure rate 12.8% → 5.3%, largest confirmed win).
  **W44 — report-only**, FIPS repaired by #19406/#19581. **W47 — report-only, DELIVERED IN THE SUGGESTED
  SHAPE**: `ca5d33eb70`/#20349 made the e2e cache restore-only over `web/.next/cache`, dropped `~/.npm`,
  left `warm-caches.yml` the only writer (**e2e Build −35%, job −17%**).
- **W48 — NO DIFF, both passes.** PRIMARY (merge-queue batching) is a **branch-protection setting, not a repo
  file**; the ai-gateway cache collides with a stated security constraint; the otelReplay split and the
  session-factory migration are real but unverifiable without `pnpm`/DB/Playwright.
- **W49 — NO DIFF, best outcome yet: `#20811` (11-25) delivered TWO ledger items in one PR** — the otelReplay
  split *and* a shorter ai-gateway build (job 284→150.5s). **SIX weeks running the real win was report-only
  and FOUR of the six shipped anyway. A PARKED-but-named item is not a dead item** — this one sat "worth one
  fresh look" for two weeks and a human did exactly it. **Keep naming the file and the arithmetic even when
  you cannot run it.** But halving the ai-gateway job did **not** move its gating cost (265 with vs 212
  without = ~53s, vs W48's ~55s) — **a job that is simply LAST gets no credit for getting shorter.**

## Flaky tracking
- **W49 (11-30): ONE PROBABLE + ONE RECURRING CLASS.** (a) `web models-trpc.servertest.ts > "lists and reads
  models whose usage keys contain dots"` — `tests-web (mode)` only, **two SHAs an hour apart**, siblings green
  (see the cascade-or-flake rule); needs a DB to reproduce. (b) **`tests-fips (web)` fails where no other leg
  does** — 11-25/26/27, every non-FIPS leg green on the same commit; 11-27 named 8 tests across
  `datasets-metrics` / `table-view-preset-retirement` / `unstable-billable-units-api`. **Non-gating, which is
  exactly why nobody noticed.**
- **W48 (11-23): TWO CONFIRMED, both proved by finding the test PASSING.** (a) `worker/traceBatchDelete
  BatchAction.test.ts > "deletes only selected legacy traces…"`. (b) `web .../DropdownMenu.stories.tsx` —
  **FILE-level**: two *different* stories, two days, ~20 siblings green. **When no single test name recurs,
  name the FILE and say so.**
- **W47 (11-16): ONE CONFIRMED.** `worker/correctionScoreBilling.test.ts > "counts CORRECTION score rows from
  the billing cutoff"` (`[flaky]`, retries=2, on a SUCCESSFUL run). **Mechanism certain:** 3 rows reusing ONE
  `randomUUID` at cutoff+0ms/+1s/+2s share the **complete** `ReplacingMergeTree` sort key, and both billing
  queries are bare `count(*)` **without `FINAL`**. **Don't just fix the test** — the risk is in prod.
- **WATCHLIST, all quiet — absence is not a fix, do not mark resolved:** `correctionScoreBilling` (above);
  `executeInAppAgentRun.test.ts > "passes repository skills when no managed tag is configured"` (retries=3
  exhausted 11-12, `mode-azure`); `dataRetentionProcessing.test.ts` Asia/Tokyo + `nativeOtelMedia.unit.test.ts`
  — a timezone test failing on one date is usually **date-dependent, not flaky**, check the date first.
  **STILL UNKNOWN:** `web/src/__e2e__/app-shell-overflow.spec.ts` is **Playwright**, invisible to vitest
  sampling — needs an `e2e-tests` log.

## Known CI waste — report only, never propose (fixes live in edit-forbidden `.github/workflows/**`)
- **`scripts/ci/retry-on-merge-queue.sh`** (`d22b43062`/#18287, 10-15 — changes flake semantics mid-history)
  wraps `pipeline.yml` 214/446/492/494/608/1442 only (`cargo test`, `@repo/eslint-plugin`, `@repo/in-app-agent
  -sandbox-runtime`, `@langfuse/shared`, `web run test:e2e`) — **NOT** `tests-web-client`/`-web`/`-worker`/
  `-fips`, `e2e-server-tests`. `merge_group` only; no retry at exit ≥ 128. **`Both attempts failed` proves
  DETERMINISM.**
- **`test-ai-gateway-e2e` is the top open runtime item (11-23, STILL OPEN 11-30).** `pipeline.yml` 1685-1790.
  **`#20811` halved the JOB (284→150.5s) and changed the GATING cost by nothing**: gated 265s in the 10 of 32
  W49 runs where it ran vs 212s in the 22 where it did not = **~53s**, against W48's ~55s (300 vs 245.5).
  **The build is no longer the lever — the job is simply last.** Cache-cold **deliberately**: 1709-1710 and
  1749-1751 keep this secret-bearing job off shared package-manager state (`pnpm/setup cache:false`,
  `setup-node package-manager-cache:false`, direct `golang-migrate`). It then pays `pnpm install`, `docker
  compose up`, migrate+seed, **two `rustup toolchain install`s**, a cargo build. **W47's cache fix CANNOT be
  copied here** — only a *job-scoped* cache preserves isolation, a human security call. **When a workflow
  comment states a constraint, quote it and hand the tradeoff over.**
- **MERGE-QUEUE BATCHING — the biggest single lever, and it is NOT a repo file (11-23).** Semantic merge
  conflicts caused 32 of W48's 53 failures; batch size 1 for typecheck-sensitive changes, or rebasing queue
  entries on the queue head, catches every one. Branch-protection setting — never try to diff it.
- **`tests-fips (web|worker)` gates nothing but bills every merge-queue run** (10-12 → 11-30): **W49 made it
  the ENTIRE execution envelope — longest job in 32 of 32, fipsMax 267 ≈ execution 268.** W44's argument for
  gating it is weaker now the breakage is fixed and the post-gate tail is ~9s. **Its toolchain has broken on
  a base-image change twice, REPAIRED (11-16)** — `scripts/ci/fips-tests.sh:28-31` is the guard. **When a
  Dockerfile comment states a constraint, grep CI scripts for the guard enforcing it.**
- **`test-worker-llm-connections` makes LIVE third-party provider calls inside the gating path** (NEW 11-30):
  3 of W49's 19 failures were Bedrock `eu.anthropic.claude-haiku-5-5` returning `"no usable structured
  output"` in `topicsLlmProviders.test.ts`. 16% of a week's ejections owned by someone else's uptime.
- **Storybook shard — TWO separate costs, separated 11-30; still never measured.** 83.93s Duration, `setup`
  **37.69s = 45%** over **416 files ≈ 91ms/file** of browser-mode module init. **That is NOT the `beforeEach`**:
  `web/.storybook/vitest.setup.ts:11-13` registers a global `beforeEach` calling `commands.resetStorybook
  Pointer()` — a browser→Node round trip **per test, 2286 of them** — which lands in `tests` (198.30s), a
  different line. Fixing either needs a Playwright browser. Not on the critical path.

## Output contract
- No PRs, ever. One issue per run (`CI Runtime Report: `, label `ci-performance`, assignee `wochinge`).
  `issues.json` supersedes `prs.json` (kept, empty). **`$GITHUB_STEP_SUMMARY` is NOT writable** (ENOENT).
- **No issue-search tool exists** — GitHub MCP offers only `actions_*`/`get_job_logs` + PR readers, so a past
  issue's number/url can never be backfilled; entries stay `number: null`. Filed 08-24, 09-07 — don't re-file.
- Mermaid gate: **4 blocks** (daily Chart 1 + Chart 2, plus the weekly-x-axis versions), palette pinned
  `#3987e5,#de5a20,#8875e0`; count the literal blocks before submitting. `issues.json` entries carry a
  `status` (`open`/`closed-stale`/`closed-delivered`/`superseded-by-<date>`) — **only refresh `open` ones**
  (11-30: 1 open, 16 closed), so the refresh pass is cheap — don't re-read them all. **Classification gap**:
  `run SQL-equivalence tests` (`tests-shared`) is absent from the prompt's failing-step table — it is a
  **test** step (golden-snapshot diff, blocking since #19970).

## Tooling notes
- **Compute the ISO week label, don't assume it** (`-partial-<MMDD>`/`-pass2` when incomplete or colliding);
  `date -u +"%G-W%V"` is rejected (simple_expansion). **`perPage: 100` WORKS on `list_workflow_runs`**, but
  there is still **no `created` filter** and `event`/`branch` return **stale** data — **fetch unfiltered,
  filter client-side**. The sweep reaches back ~3 days at 700 runs; **older days AND their run COUNTS must be
  reused from `history/`** (11-23: a fresh sweep saw 52 runs on 11-20 where pass 1 saw 79).
- **OVERSIZED `get_job_logs` IS THE CHEAP PATH — AND A SMALL TAIL IS THE EXPENSIVE ONE** (10-19, proved hard
  11-30). Over the cap ⇒ written to a file, **~0 context**. Under it ⇒ inlined at **15-25k tokens** (base64
  icons; payload repeated in `content[].text` *and* `structuredContent`). **So ask for MORE lines, not fewer.**
  Two sinks: the session `tool-results/*.txt` dir **and** `/tmp/gh-aw/mcp-payloads/<hash>/payload.json` — same
  parse shape, read whichever the result names. **Tail sizing, CORRECTED 11-30** (11-23's were far too small):
  web/worker/storybook **900-1100**; `tests-fips` needs **4500** — its last **1600** lines are 100% docker
  listing and cleanup epilogue, so a 1600 tail greps **0 hits** and looks like a parse bug. **A failed
  `lint`/`typecheck`/`Build` needs a GREP, not a bigger tail** (`/error TS\d+|##\[error\]|Module not found/`)
  — **but `web#typecheck` is unrecoverable either way**: turbo collapses the diagnostic into a `##[group]` and
  the tail shows only `Failed: web#typecheck`. **Accept the job-level attribution and move on.**
- **The vitest reporter prints `N. <duration><unit> <name>` — DURATION FIRST** (11-23); a `name duration`
  regex silently yields `nullms`. Use `/^(?:\d+\.|-)\s*(\d+(?:\.\d+)?)(ms|s)\s+(.+)$/`, then strip a trailing
  `( N tests)` off the file name. The same blocks carry `Test Files`/`Tests`/`Duration` — **pull those too**.
  **An absent `Retried tests (N):` or `Failed tests (N):` block means ZERO** — but strip ANSI
  (`\u001b\[[0-9;]*m`) first or every header misses.
- **⚠ SAVED LOG FILES CONTAIN THE SAME TEXT TWICE** (11-16), once escaped (`\\u003e`) and once not, so every
  reporter row parses twice and medians silently double-count. **Normalise ALL backslash depths before dedup**:
  `replace(/\\+u003e/g,">")` then `replace(/\\+(?=[>&'"<])/g,"")`; key `seen` on the normalised string.
  MCP dumps are a JSON **array of content items**; the payload is the first `.text` >200 chars that parses as
  JSON. Runs nest `{method, workflow_runs:{workflow_runs:[…]}}`, jobs `{method, workflow_jobs:{jobs:[…]}}` —
  **a `jobsOf()` checking only `o.jobs` returns 0 SILENTLY and reads like an empty week (bitten 11-30 despite
  this line existing — check `o.workflow_jobs.jobs` FIRST).** **Never `Read` these files**; parse with Node
  (not Python). **`list_workflow_jobs` is also the cheapest flake test there is**: every sibling matrix leg's
  conclusion for one commit at no log cost.
- **Step names are exact, not guessable, AND THEY GET RENAMED** (11-16, bitten again 11-23): the e2e job's run
  step is **`Run e2e tests`**, not `run tests`. `ca5d33eb70` renamed `Cache Next.js builds` → **`Restore
  Next.js build cache`** and the stale matcher returned `null` for 30/32 runs — which reads like an outage.
  **Dump one job's step list every run**; keep matchers as a fallback chain (`stepSec(a) ?? stepSec(b)`).
- Scripts in `/tmp/gh-aw/agent/` are **not persisted** — rewrite each run. Pipeline that works: `runs.js`
  (sweep → `allruns.json`) → `jobs.js` → `metrics.js` (record `pole`/`gateEnd` per run — pole analysis is then
  free) → `classify.js`, `vitest.js`, `loggrep.js`, `svg.js`. **Re-derive every number from the JSON before
  writing it into memory — transcribing per-run arrays from a median by hand produced 4 wrong rows on 11-30.**
- **Write temp scripts with `Write`, never the repo**; copy response paths **including the session-id segment**
  (else ENOENT) and invoke absolute. Sandbox bash blocks **heredocs**, `bash script.sh`, `jq -f`, `git -C
  <abspath>`, inline env prefixes, `which`, `corepack`, bare `npm --version`. Compound `&&`/`;`/pipes DO work
  inside one `cd <repo> && …`. Use `Glob`/`Grep` + `node -e`; keep every parser idempotent and re-runnable.
- **`pnpm`/`turbo` are NOT installed and `node_modules` DOES NOT EXIST** (10-05 → 11-30). **Cheapest proof,
  costs no denied command: `Glob` for `node_modules/.bin/vitest` and `web/node_modules/**` — both empty.**
  (`pnpm install` exits 0 while printing `command not found`; `corepack`/`npm`/`which` probes are **denied**.)
  Only `node`/`npx`. Nothing needing a dependency resolve, build, image, browser or test run is verifiable —
  derive statically and say so; dependency-free logic CAN be benchmarked. `turbo.json` is JSONC: strip `//`.
  **This is why product-code fixes never ship as diffs.** DB: `host.docker.internal` → `EAI_AGAIN` since
  08-03 — don't re-attempt until github/gh-aw#52140 or github/gh-aw-firewall#7268 closes.
- `.svg` files DO persist (`charts/` holds 19). Generator: reusable `panel(oy, ph, title, xs, series, ymax)` —
  **parameterise `ymax`** (hardcoding overflowed once), `null` days bridged by a dashed segment, `.toFixed(1)`
  every coordinate (raw floats emit `62.400000000006`), `&amp;`/`&lt;`-escape labels.
