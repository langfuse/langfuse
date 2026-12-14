import assert from "node:assert/strict";
import { execFile as execFileCb } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

const execFile = promisify(execFileCb);

import {
  DEFAULT_DEDUPE_WINDOW_MINUTES,
  NOTIFIED_MARKER,
  SUPPRESSED_MARKER,
  createGitHubApi,
  extractJobExcerpt,
  extractPrNumberFromCommitMessage,
  formatMessage,
  isBotActor,
  normalizeErrorExcerpt,
  prepareNotification,
  resolveActor,
  resolveDedupeWindowMinutes,
} from "./notify-slack-failure.mjs";

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), "../..");

const IRON_BANK_LOG_RUN_1 = [
  "2026-12-07T10:00:01.123Z ##[group]Run docker/login-action",
  "2026-12-07T10:00:02.456Z ##[error]ServerBusy: Egress is over the account limit (request id: 11111111-2222-3333-4444-555555555555, commit deadbeef1234)",
  "2026-12-07T10:00:02.457Z ##[error]Process completed with exit code 1.",
  "2026-12-07T10:00:03.000Z ##[group]Post Login to Iron Bank",
  "2026-12-07T10:00:03.100Z ##[error]Post step noise should be ignored",
].join("\n");

const IRON_BANK_LOG_RUN_2 = [
  "2026-12-07T10:15:01.999Z ##[group]Run docker/login-action",
  "2026-12-07T10:15:02.888Z ##[error]ServerBusy: Egress is over the account limit (request id: aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee, commit cafebabe5678)",
  "2026-12-07T10:15:02.889Z ##[error]Process completed with exit code 1.",
].join("\n");

function makeFailedJob(id, name, stepName, conclusion = "failure") {
  return {
    id,
    name,
    conclusion,
    steps: [{ name: stepName, conclusion }],
  };
}

function makeMockApi({
  pulls = [],
  commit = null,
  currentRun = { id: 200, workflow_id: 42, head_branch: "main" },
  workflowRuns = [],
  jobsByRun = {},
  logsByJob = {},
  errors = {},
} = {}) {
  const calls = [];
  return {
    calls,
    async listCommitPulls(repository, sha) {
      calls.push(["listCommitPulls", repository, sha]);
      if (errors.listCommitPulls) throw errors.listCommitPulls;
      return pulls;
    },
    async getCommit(repository, sha) {
      calls.push(["getCommit", repository, sha]);
      if (errors.getCommit) throw errors.getCommit;
      return commit;
    },
    async getWorkflowRun(repository, runId) {
      calls.push(["getWorkflowRun", repository, runId]);
      if (errors.getWorkflowRun) throw errors.getWorkflowRun;
      return currentRun;
    },
    async listWorkflowRuns(repository, workflowId, opts) {
      calls.push(["listWorkflowRuns", repository, workflowId, opts]);
      if (errors.listWorkflowRuns) throw errors.listWorkflowRuns;
      return workflowRuns;
    },
    async listRunJobs(repository, runId) {
      calls.push(["listRunJobs", repository, runId]);
      if (errors.listRunJobs) throw errors.listRunJobs;
      return jobsByRun[String(runId)] ?? [];
    },
    async getJobLogs(repository, jobId) {
      calls.push(["getJobLogs", repository, jobId]);
      if (errors.getJobLogs) throw errors.getJobLogs;
      return logsByJob[String(jobId)] ?? "";
    },
  };
}

test("formatMessage applies normalized severity prefixes without double-prefixing", () => {
  assert.equal(
    formatMessage("❌ Deploy failed on production", "PROD"),
    "[PROD] ❌ Deploy failed on production",
  );
  assert.equal(
    formatMessage("❌ Deploy failed on main", "staging"),
    "[STAGING] ❌ Deploy failed on main",
  );
  assert.equal(
    formatMessage("❌ CI failed on main", "unknown"),
    "[CI] ❌ CI failed on main",
  );
  assert.equal(
    formatMessage("[PROD] ❌ Release failed on v4.98.0", "PROD"),
    "[PROD] ❌ Release failed on v4.98.0",
  );
});

test("resolveDedupeWindowMinutes disables dedup for PROD and honors configured CI/STAGING windows", () => {
  assert.equal(resolveDedupeWindowMinutes("PROD", ""), 0);
  assert.equal(resolveDedupeWindowMinutes("PROD", "60"), 0);
  assert.equal(
    resolveDedupeWindowMinutes("CI", ""),
    DEFAULT_DEDUPE_WINDOW_MINUTES,
  );
  assert.equal(resolveDedupeWindowMinutes("STAGING", "30"), 30);
  assert.equal(resolveDedupeWindowMinutes("CI", "0"), 0);
  assert.equal(resolveDedupeWindowMinutes("CI", "-5"), 0);
  assert.equal(resolveDedupeWindowMinutes("CI", "not-a-number"), 0);
});

test("isBotActor and PR/human author resolution handle merge queue, fallbacks, and API failures", async () => {
  assert.equal(isBotActor("github-merge-queue[bot]"), true);
  assert.equal(isBotActor("dependabot[bot]"), true);
  assert.equal(isBotActor("langfuse-bot"), true);
  assert.equal(isBotActor("octocat"), false);

  // Human actor bypasses API lookups.
  const humanApi = makeMockApi();
  assert.equal(
    await resolveActor({
      api: humanApi,
      repository: "langfuse/langfuse",
      sha: "abc123",
      actor: "alice",
      eventName: "push",
    }),
    "alice",
  );
  assert.equal(humanApi.calls.length, 0);

  // Scheduled and manually dispatched bot runs never blame HEAD's merged PR author.
  const scheduledApi = makeMockApi({
    pulls: [
      {
        number: 999,
        html_url: "https://github.com/langfuse/langfuse/pull/999",
        merged_at: "2026-12-14T10:00:00Z",
        merge_commit_sha: "abc123",
        user: { login: "unrelated-author" },
      },
    ],
  });
  for (const eventName of ["schedule", "workflow_dispatch"]) {
    assert.equal(
      await resolveActor({
        api: scheduledApi,
        repository: "langfuse/langfuse",
        sha: "abc123",
        actor: "github-actions[bot]",
        eventName,
      }),
      "github-actions[bot]",
    );
  }
  assert.equal(scheduledApi.calls.length, 0);

  // Merge queue bot resolves exact merged PR and human PR author.
  const prApi = makeMockApi({
    pulls: [
      {
        number: 100,
        html_url: "https://github.com/langfuse/langfuse/pull/100",
        merged_at: "2026-12-14T09:00:00Z",
        merge_commit_sha: "other",
        user: { login: "bob" },
      },
      {
        number: 205,
        html_url: "https://github.com/langfuse/langfuse/pull/205",
        merged_at: "2026-12-14T10:00:00Z",
        merge_commit_sha: "sha205",
        user: { login: "carol" },
      },
    ],
  });
  assert.equal(
    await resolveActor({
      api: prApi,
      repository: "langfuse/langfuse",
      sha: "sha205",
      actor: "github-merge-queue[bot]",
    }),
    "carol (PR #205: https://github.com/langfuse/langfuse/pull/205)",
  );

  // When /pulls fails, falls back to commit author and squash-merge PR number.
  const commitFallbackApi = makeMockApi({
    errors: { listCommitPulls: new Error("403 Forbidden") },
    commit: {
      author: { login: "dave" },
      commit: {
        author: { name: "Dave Dev" },
        message: "feat: fix billing chart (#21042)\n\nDetails",
      },
    },
  });
  assert.equal(
    await resolveActor({
      api: commitFallbackApi,
      repository: "langfuse/langfuse",
      sha: "sha21042",
      actor: "github-merge-queue[bot]",
    }),
    "dave (PR #21042: https://github.com/langfuse/langfuse/pull/21042)",
  );

  // When commit has no GitHub user login, falls back to git author name.
  const gitNameApi = makeMockApi({
    pulls: [],
    commit: {
      author: null,
      commit: {
        author: { name: "Eve Engineer" },
        message: "chore: direct push",
      },
    },
  });
  assert.equal(
    await resolveActor({
      api: gitNameApi,
      repository: "langfuse/langfuse",
      sha: "sha999",
      actor: "github-merge-queue[bot]",
    }),
    "Eve Engineer",
  );

  // When all lookups fail, falls back gracefully to original github.actor.
  const failingApi = makeMockApi({
    errors: {
      listCommitPulls: new Error("network down"),
      getCommit: new Error("network down"),
    },
  });
  assert.equal(
    await resolveActor({
      api: failingApi,
      repository: "langfuse/langfuse",
      sha: "sha000",
      actor: "github-merge-queue[bot]",
    }),
    "github-merge-queue[bot]",
  );

  assert.equal(
    extractPrNumberFromCommitMessage("Merge pull request #777 from foo/bar"),
    777,
  );
});

test("extractJobExcerpt and normalizeErrorExcerpt isolate core outage errors and preserve tail differences", () => {
  const excerpt1 = extractJobExcerpt(IRON_BANK_LOG_RUN_1);
  const excerpt2 = extractJobExcerpt(IRON_BANK_LOG_RUN_2);
  assert.match(excerpt1, /ServerBusy: Egress is over the account limit/);
  assert.doesNotMatch(excerpt1, /Post step noise/);
  assert.doesNotMatch(excerpt1, /Process completed with exit code/);
  assert.equal(
    normalizeErrorExcerpt(excerpt1),
    normalizeErrorExcerpt(excerpt2),
  );

  // Long excerpts differing only at the tail must still produce distinct signatures.
  const sharedPrefix = "x".repeat(210);
  assert.notEqual(
    normalizeErrorExcerpt(`${sharedPrefix} failed in auth.test.ts`),
    normalizeErrorExcerpt(`${sharedPrefix} failed in billing.test.ts`),
  );
});

test("prepareNotification suppresses repeated identical outage bursts within cooldown window", async () => {
  const now = Date.parse("2026-12-07T10:20:00Z");
  const api = makeMockApi({
    pulls: [
      {
        number: 301,
        html_url: "https://github.com/langfuse/langfuse/pull/301",
        merged_at: "2026-12-07T10:14:00Z",
        merge_commit_sha: "sha301",
        user: { login: "alice" },
      },
    ],
    currentRun: { id: 200, workflow_id: 42, head_branch: "main" },
    workflowRuns: [
      {
        id: 200,
        status: "in_progress",
        conclusion: null,
        updated_at: "2026-12-07T10:20:00Z",
      },
      {
        id: 199,
        status: "completed",
        conclusion: "failure",
        updated_at: "2026-12-07T10:05:00Z",
        html_url: "https://github.com/langfuse/langfuse/actions/runs/199",
      },
    ],
    jobsByRun: {
      200: [
        makeFailedJob(2001, "test-docker-build (web)", "Login to Iron Bank"),
        { id: 2002, name: "all-ci-passed", conclusion: "failure", steps: [] },
        { id: 2003, name: "notify-ci-failure", conclusion: null, steps: [] },
      ],
      199: [
        makeFailedJob(1991, "test-docker-build (web)", "Login to Iron Bank"),
        makeFailedJob(1992, "test-docker-build (worker)", "Login to Iron Bank"),
        { id: 1993, name: "all-ci-passed", conclusion: "failure", steps: [] },
        {
          id: 1994,
          name: "notify-ci-failure",
          conclusion: "success",
          steps: [],
        },
      ],
    },
    logsByJob: {
      2001: IRON_BANK_LOG_RUN_2,
      1991: IRON_BANK_LOG_RUN_1,
      1992: IRON_BANK_LOG_RUN_1,
      1994: NOTIFIED_MARKER,
    },
  });

  const result = await prepareNotification({
    api,
    repository: "langfuse/langfuse",
    runId: "200",
    sha: "sha301",
    actor: "github-merge-queue[bot]",
    selfJob: "notify-ci-failure",
    ignoreJob: "all-ci-passed",
    message: "❌ CI failed on main",
    severity: "CI",
    now,
  });

  assert.equal(result.message, "[CI] ❌ CI failed on main");
  assert.equal(
    result.actor,
    "alice (PR #301: https://github.com/langfuse/langfuse/pull/301)",
  );
  assert.equal(result.deduped, true);
  assert.equal(result.shouldNotify, false);
  assert.equal(result.matchedRunId, 199);
});

test("burst dedup does not suppress on new errors, passing run in between, expired window, concurrent higher run, PROD, or API errors", async () => {
  const now = Date.parse("2026-12-07T11:30:00Z");

  // 1. Different error in the same job -> sends alert.
  const differentError = await prepareNotification({
    api: makeMockApi({
      currentRun: { id: 200, workflow_id: 42, head_branch: "main" },
      workflowRuns: [
        {
          id: 199,
          status: "completed",
          conclusion: "failure",
          updated_at: "2026-12-07T11:20:00Z",
        },
      ],
      jobsByRun: {
        200: [makeFailedJob(2001, "tests-web", "Run vitest")],
        199: [
          makeFailedJob(1991, "tests-web", "Run vitest"),
          { id: 1992, name: "notify-ci-failure", conclusion: "success" },
        ],
      },
      logsByJob: {
        2001: "##[error]AssertionError in billing.test.ts",
        1991: "##[error]AssertionError in auth.test.ts",
        1992: NOTIFIED_MARKER,
      },
    }),
    repository: "langfuse/langfuse",
    runId: "200",
    sha: "sha1",
    actor: "alice",
    selfJob: "notify-ci-failure",
    message: "❌ CI failed on main",
    severity: "CI",
    now,
  });
  assert.equal(differentError.shouldNotify, true);
  assert.equal(differentError.deduped, false);

  // 2. Passing run between prior failure and current failure -> resets streak, sends alert.
  const afterRecovery = await prepareNotification({
    api: makeMockApi({
      currentRun: { id: 202, workflow_id: 42, head_branch: "main" },
      workflowRuns: [
        {
          id: 201,
          status: "completed",
          conclusion: "success",
          updated_at: "2026-12-07T11:25:00Z",
        },
        {
          id: 199,
          status: "completed",
          conclusion: "failure",
          updated_at: "2026-12-07T11:20:00Z",
        },
      ],
      jobsByRun: {
        202: [
          makeFailedJob(2021, "test-docker-build (web)", "Login to Iron Bank"),
        ],
        199: [
          makeFailedJob(1991, "test-docker-build (web)", "Login to Iron Bank"),
          { id: 1992, name: "notify-ci-failure", conclusion: "success" },
        ],
      },
      logsByJob: {
        2021: IRON_BANK_LOG_RUN_2,
        1991: IRON_BANK_LOG_RUN_1,
        1992: NOTIFIED_MARKER,
      },
    }),
    repository: "langfuse/langfuse",
    runId: "202",
    sha: "sha2",
    actor: "alice",
    selfJob: "notify-ci-failure",
    message: "❌ CI failed on main",
    severity: "CI",
    now,
  });
  assert.equal(afterRecovery.shouldNotify, true);

  // 3. Prior failure outside cooldown window -> sends alert.
  const expiredWindow = await prepareNotification({
    api: makeMockApi({
      currentRun: { id: 200, workflow_id: 42, head_branch: "main" },
      workflowRuns: [
        {
          id: 199,
          status: "completed",
          conclusion: "failure",
          updated_at: "2026-12-07T10:00:00Z", // 90m ago (> 60m)
        },
      ],
      jobsByRun: {
        200: [
          makeFailedJob(2001, "test-docker-build (web)", "Login to Iron Bank"),
        ],
        199: [
          makeFailedJob(1991, "test-docker-build (web)", "Login to Iron Bank"),
          { id: 1992, name: "notify-ci-failure", conclusion: "success" },
        ],
      },
      logsByJob: {
        2001: IRON_BANK_LOG_RUN_2,
        1991: IRON_BANK_LOG_RUN_1,
        1992: NOTIFIED_MARKER,
      },
    }),
    repository: "langfuse/langfuse",
    runId: "200",
    sha: "sha3",
    actor: "alice",
    selfJob: "notify-ci-failure",
    message: "❌ CI failed on main",
    severity: "CI",
    now,
  });
  assert.equal(expiredWindow.shouldNotify, true);

  // 4. Higher run ID or prior run whose notify job failed -> sends alert.
  const concurrentOrFailedNotify = await prepareNotification({
    api: makeMockApi({
      currentRun: { id: 200, workflow_id: 42, head_branch: "main" },
      workflowRuns: [
        {
          id: 205,
          status: "completed",
          conclusion: "failure",
          updated_at: "2026-12-07T11:29:00Z",
        },
        {
          id: 199,
          status: "completed",
          conclusion: "failure",
          updated_at: "2026-12-07T11:25:00Z",
        },
      ],
      jobsByRun: {
        200: [
          makeFailedJob(2001, "test-docker-build (web)", "Login to Iron Bank"),
        ],
        205: [
          makeFailedJob(2051, "test-docker-build (web)", "Login to Iron Bank"),
          { id: 2052, name: "notify-ci-failure", conclusion: "success" },
        ],
        199: [
          makeFailedJob(1991, "test-docker-build (web)", "Login to Iron Bank"),
          { id: 1992, name: "notify-ci-failure", conclusion: "failure" },
        ],
      },
      logsByJob: {
        2001: IRON_BANK_LOG_RUN_2,
        2051: IRON_BANK_LOG_RUN_1,
        2052: NOTIFIED_MARKER,
        1991: IRON_BANK_LOG_RUN_1,
        1992: NOTIFIED_MARKER,
      },
    }),
    repository: "langfuse/langfuse",
    runId: "200",
    sha: "sha4",
    actor: "alice",
    selfJob: "notify-ci-failure",
    message: "❌ CI failed on main",
    severity: "CI",
    now,
  });
  assert.equal(concurrentOrFailedNotify.shouldNotify, true);

  // 5. PROD alerts are NEVER suppressed even with matching prior failure and explicit dedupe window.
  const prodAlert = await prepareNotification({
    api: makeMockApi({
      currentRun: { id: 200, workflow_id: 42, head_branch: "production" },
      workflowRuns: [
        {
          id: 199,
          status: "completed",
          conclusion: "failure",
          updated_at: "2026-12-07T11:25:00Z",
        },
      ],
      jobsByRun: {
        200: [makeFailedJob(2001, "ecs-deploy", "Login to Iron Bank")],
        199: [
          makeFailedJob(1991, "ecs-deploy", "Login to Iron Bank"),
          { id: 1992, name: "notify-slack-on-failure", conclusion: "success" },
        ],
      },
      logsByJob: {
        2001: IRON_BANK_LOG_RUN_2,
        1991: IRON_BANK_LOG_RUN_1,
        1992: NOTIFIED_MARKER,
      },
    }),
    repository: "langfuse/langfuse",
    runId: "200",
    sha: "sha5",
    actor: "alice",
    selfJob: "notify-slack-on-failure",
    message: "❌ Deploy failed on production",
    severity: "PROD",
    dedupeWindowMinutes: "60",
    now,
  });
  assert.equal(prodAlert.message, "[PROD] ❌ Deploy failed on production");
  assert.equal(prodAlert.shouldNotify, true);
  assert.equal(prodAlert.deduped, false);

  // 6. Fail-open when GitHub API fails during dedup check.
  const failOpen = await prepareNotification({
    api: makeMockApi({
      errors: { listWorkflowRuns: new Error("502 Bad Gateway") },
      jobsByRun: {
        200: [
          makeFailedJob(2001, "test-docker-build (web)", "Login to Iron Bank"),
        ],
      },
      logsByJob: { 2001: IRON_BANK_LOG_RUN_2 },
    }),
    repository: "langfuse/langfuse",
    runId: "200",
    sha: "sha6",
    actor: "alice",
    selfJob: "notify-ci-failure",
    message: "❌ CI failed on main",
    severity: "CI",
    now,
  });
  assert.equal(failOpen.shouldNotify, true);
  assert.equal(failOpen.deduped, false);
});

test("createGitHubApi strips Authorization header when following cross-origin log redirects", async () => {
  const requests = [];
  const api = createGitHubApi({
    token: "secret-token",
    fetchImpl: async (url, init) => {
      requests.push({ url, headers: init?.headers });
      if (new URL(url).hostname === "api.github.com") {
        return {
          status: 302,
          ok: false,
          headers: new Headers({
            location:
              "https://pipelines.actions.githubusercontent.com/logs/123?sig=abc",
          }),
        };
      }
      return {
        status: 200,
        ok: true,
        text: async () => "log body",
      };
    },
  });

  const text = await api.getJobLogs("langfuse/langfuse", 123);
  assert.equal(text, "log body");
  assert.equal(requests.length, 2);
  assert.equal(requests[0].headers.Authorization, "Bearer secret-token");
  assert.equal(requests[1].headers, undefined);
});

test("burst dedup measures cooldown from the last alerted run, ignoring prior suppressed runs", async () => {
  const now = Date.parse("2026-12-07T11:10:00Z");

  // Run 190 alerted 70m ago (outside 60m window); Run 195 was suppressed 20m ago.
  // Run 200 must NOT treat Run 195 as a fresh alert anchor and must re-alert.
  const afterCooldownExpires = await prepareNotification({
    api: makeMockApi({
      currentRun: { id: 200, workflow_id: 42, head_branch: "main" },
      workflowRuns: [
        {
          id: 195,
          status: "completed",
          conclusion: "failure",
          updated_at: "2026-12-07T10:50:00Z", // 20m ago (suppressed)
        },
        {
          id: 190,
          status: "completed",
          conclusion: "failure",
          updated_at: "2026-12-07T10:00:00Z", // 70m ago (alerted, expired)
        },
      ],
      jobsByRun: {
        200: [
          makeFailedJob(2001, "test-docker-build (web)", "Login to Iron Bank"),
        ],
        195: [
          makeFailedJob(1951, "test-docker-build (web)", "Login to Iron Bank"),
          { id: 1952, name: "notify-ci-failure", conclusion: "success" },
        ],
        190: [
          makeFailedJob(1901, "test-docker-build (web)", "Login to Iron Bank"),
          { id: 1902, name: "notify-ci-failure", conclusion: "success" },
        ],
      },
      logsByJob: {
        2001: IRON_BANK_LOG_RUN_2,
        1951: IRON_BANK_LOG_RUN_1,
        1952: `::notice::${SUPPRESSED_MARKER} Suppressing duplicate Slack alert`,
        1901: IRON_BANK_LOG_RUN_1,
        1902: NOTIFIED_MARKER,
      },
    }),
    repository: "langfuse/langfuse",
    runId: "200",
    sha: "sha1",
    actor: "alice",
    selfJob: "notify-ci-failure",
    message: "❌ CI failed on main",
    severity: "CI",
    now,
  });
  assert.equal(afterCooldownExpires.shouldNotify, true);
  assert.equal(afterCooldownExpires.deduped, false);

  // Run 190 alerted 45m ago (inside 60m window); Run 195 was suppressed 15m ago.
  // Run 200 skips Run 195 and suppresses against Run 190.
  const withinCooldown = await prepareNotification({
    api: makeMockApi({
      currentRun: { id: 200, workflow_id: 42, head_branch: "main" },
      workflowRuns: [
        {
          id: 195,
          status: "completed",
          conclusion: "failure",
          updated_at: "2026-12-07T10:55:00Z",
        },
        {
          id: 190,
          status: "completed",
          conclusion: "failure",
          updated_at: "2026-12-07T10:25:00Z",
          html_url: "https://github.com/langfuse/langfuse/actions/runs/190",
        },
      ],
      jobsByRun: {
        200: [
          makeFailedJob(2001, "test-docker-build (web)", "Login to Iron Bank"),
        ],
        195: [
          makeFailedJob(1951, "test-docker-build (web)", "Login to Iron Bank"),
          { id: 1952, name: "notify-ci-failure", conclusion: "success" },
        ],
        190: [
          makeFailedJob(1901, "test-docker-build (web)", "Login to Iron Bank"),
          { id: 1902, name: "notify-ci-failure", conclusion: "success" },
        ],
      },
      logsByJob: {
        2001: IRON_BANK_LOG_RUN_2,
        1951: IRON_BANK_LOG_RUN_1,
        1952: `::notice::${SUPPRESSED_MARKER} Suppressing duplicate Slack alert`,
        1901: IRON_BANK_LOG_RUN_1,
        1902: NOTIFIED_MARKER,
      },
    }),
    repository: "langfuse/langfuse",
    runId: "200",
    sha: "sha2",
    actor: "alice",
    selfJob: "notify-ci-failure",
    message: "❌ CI failed on main",
    severity: "CI",
    now,
  });
  assert.equal(withinCooldown.shouldNotify, false);
  assert.equal(withinCooldown.deduped, true);
  assert.equal(withinCooldown.matchedRunId, 190);

  // If the prior notify-job log is empty/unavailable (e.g. logs API error), fail open and alert.
  const emptyPriorSelfLog = await prepareNotification({
    api: makeMockApi({
      currentRun: { id: 200, workflow_id: 42, head_branch: "main" },
      workflowRuns: [
        {
          id: 195,
          status: "completed",
          conclusion: "failure",
          updated_at: "2026-12-07T10:55:00Z",
        },
      ],
      jobsByRun: {
        200: [
          makeFailedJob(2001, "test-docker-build (web)", "Login to Iron Bank"),
        ],
        195: [
          makeFailedJob(1951, "test-docker-build (web)", "Login to Iron Bank"),
          { id: 1952, name: "notify-ci-failure", conclusion: "success" },
        ],
      },
      logsByJob: {
        2001: IRON_BANK_LOG_RUN_2,
        1951: IRON_BANK_LOG_RUN_1,
        1952: "",
      },
    }),
    repository: "langfuse/langfuse",
    runId: "200",
    sha: "sha3",
    actor: "alice",
    selfJob: "notify-ci-failure",
    message: "❌ CI failed on main",
    severity: "CI",
    now,
  });
  assert.equal(emptyPriorSelfLog.shouldNotify, true);
  assert.equal(emptyPriorSelfLog.deduped, false);
});

test("CLI writes GITHUB_OUTPUT variables end-to-end against GitHub API", async () => {
  const server = createServer((req, res) => {
    const url = req.url ?? "";
    if (url.startsWith("/repos/langfuse/langfuse/commits/deadbeef/pulls")) {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(
        JSON.stringify([
          {
            number: 999,
            html_url: "https://github.com/langfuse/langfuse/pull/999",
            merged_at: "2026-12-14T10:00:00Z",
            merge_commit_sha: "deadbeef",
            user: { login: "octocat" },
          },
        ]),
      );
      return;
    }
    if (url.startsWith("/repos/langfuse/langfuse/actions/runs/500/jobs")) {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(
        JSON.stringify({
          jobs: [makeFailedJob(5001, "tests-web", "Run vitest")],
        }),
      );
      return;
    }
    if (url === "/repos/langfuse/langfuse/actions/jobs/5001/logs") {
      res.writeHead(200, { "content-type": "text/plain" });
      res.end("##[error]Expected 1 to equal 2\n");
      return;
    }
    if (url === "/repos/langfuse/langfuse/actions/runs/500") {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ id: 500, workflow_id: 7, head_branch: "main" }));
      return;
    }
    if (url.startsWith("/repos/langfuse/langfuse/actions/workflows/7/runs")) {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ workflow_runs: [] }));
      return;
    }
    res.writeHead(404);
    res.end();
  });

  await new Promise((resolveListen) =>
    server.listen(0, "127.0.0.1", resolveListen),
  );
  const { port } = server.address();
  const dir = mkdtempSync(join(tmpdir(), "notify-slack-failure-"));
  const outputPath = join(dir, "github-output.txt");

  try {
    const { stdout } = await execFile(
      process.execPath,
      [join(repoRoot, "scripts/ci/notify-slack-failure.mjs")],
      {
        encoding: "utf8",
        env: {
          ...process.env,
          GH_TOKEN: "test-token",
          GITHUB_API_URL: `http://127.0.0.1:${port}`,
          GITHUB_SERVER_URL: "https://github.com",
          GITHUB_OUTPUT: outputPath,
          REPOSITORY: "langfuse/langfuse",
          RUN_ID: "500",
          SHA: "deadbeef",
          ACTOR: "github-merge-queue[bot]",
          EVENT_NAME: "push",
          SELF_JOB: "notify-ci-failure",
          MESSAGE: "❌ CI failed on main",
          SEVERITY: "CI",
        },
      },
    );
    assert.ok(stdout.includes(NOTIFIED_MARKER));
    const out = readFileSync(outputPath, "utf8");
    assert.match(out, /message<<EOF_[0-9a-f]+\n\[CI\] ❌ CI failed on main\n/);
    assert.match(
      out,
      /actor<<EOF_[0-9a-f]+\noctocat \(PR #999: https:\/\/github\.com\/langfuse\/langfuse\/pull\/999\)\n/,
    );
    assert.match(
      out,
      /reason<<EOF_[0-9a-f]+\ntests-web → Run vitest:\nExpected 1 to equal 2\n/,
    );
    assert.match(out, /should_notify<<EOF_[0-9a-f]+\ntrue\n/);
    assert.match(out, /deduped<<EOF_[0-9a-f]+\nfalse\n/);
  } finally {
    server.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
