import { randomBytes } from "node:crypto";
import { appendFileSync, realpathSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

export const DEFAULT_DEDUPE_WINDOW_MINUTES = 60;
export const MAX_JOBS = 3;
export const MAX_EXCERPT_LEN = 250;
export const MAX_REASON_LEN = 1200;
export const MAX_PRIOR_RUNS = 15;
export const SUPPRESSED_MARKER = "[notify-slack-failure:suppressed]";
export const NOTIFIED_MARKER = "[notify-slack-failure:notified]";

const VALID_SEVERITIES = new Set(["PROD", "STAGING", "CI"]);

const BOT_ACTORS = new Set([
  "github-merge-queue",
  "langfuse-bot",
  "dependabot",
  "renovate",
  "github-actions",
  "web-flow",
]);

const MERGE_QUEUE_ACTORS = new Set([
  "github-merge-queue",
  "github-merge-queue[bot]",
  "web-flow",
]);

const POST_JOB_CUTOFF_RE =
  /post |logout from|job_completed\.sh|complete job|complete runner/i;

const RUNNER_NOISE_RE =
  /^\S+ \[command\]|Removing (SSH command configuration|HTTP extra header|includeIf entries)|Temporarily overriding HOME|Adding repository directory|A job completed hook|Cleaning up orphan processes|Terminate orphan process|No active SSH sessions detected|Docker container caching not enabled|Logging (in to|out of) registry|^\S+ git version|##\[error\]Process completed with exit code|Post job cleanup\.$/;

const LEADING_TIMESTAMP_RE = /^\d{4}-\d{2}-\d{2}T[0-9:.]+Z /;
const ANSI_ESCAPE_RE = /\x1b\[[0-9;]*[a-zA-Z]/g;
const EXIT_CODE_ERROR_RE = /^Process completed with exit code [0-9]+\.$/;

export function normalizeSeverity(severity) {
  const normalized = String(severity ?? "")
    .trim()
    .toUpperCase();
  return VALID_SEVERITIES.has(normalized) ? normalized : "CI";
}

export function formatMessage(message, severity) {
  const trimmed = String(message ?? "").trim();
  const normalized = normalizeSeverity(severity);
  if (/^\[(PROD|STAGING|CI)\]\s*/i.test(trimmed)) {
    return trimmed;
  }
  return `[${normalized}] ${trimmed}`;
}

export function resolveDedupeWindowMinutes(severity, configuredMinutes) {
  // Never silently suppress [PROD] alerts.
  if (normalizeSeverity(severity) === "PROD") {
    return 0;
  }
  const raw = String(configuredMinutes ?? "").trim();
  if (raw === "") {
    return DEFAULT_DEDUPE_WINDOW_MINUTES;
  }
  const parsed = Number(raw);
  if (!Number.isFinite(parsed) || parsed <= 0) {
    return 0;
  }
  return parsed;
}

export function isBotActor(actor) {
  const normalized = String(actor ?? "")
    .trim()
    .toLowerCase();
  if (!normalized) return false;
  return normalized.endsWith("[bot]") || BOT_ACTORS.has(normalized);
}

function isMergeQueueOrSystemActor(actor) {
  const normalized = String(actor ?? "")
    .trim()
    .toLowerCase();
  if (!normalized) return true;
  return MERGE_QUEUE_ACTORS.has(normalized);
}

export function selectAssociatedPullRequest(pulls, sha) {
  if (!Array.isArray(pulls) || pulls.length === 0) return null;

  const exactMerge = pulls.find(
    (pr) => pr?.merged_at && sha && pr.merge_commit_sha === sha,
  );
  if (exactMerge) return exactMerge;

  const merged = pulls
    .filter((pr) => Boolean(pr?.merged_at))
    .sort((a, b) => {
      const timeDiff = Date.parse(b.merged_at) - Date.parse(a.merged_at);
      if (Number.isFinite(timeDiff) && timeDiff !== 0) return timeDiff;
      return (b.number ?? 0) - (a.number ?? 0);
    });
  if (merged.length > 0) return merged[0];

  return pulls[0] ?? null;
}

export function extractPrNumberFromCommitMessage(commitMessage) {
  const subject = String(commitMessage ?? "").split(/\r?\n/, 1)[0] ?? "";
  const squashMatch = subject.match(/\(#(\d+)\)\s*$/);
  if (squashMatch) return Number(squashMatch[1]);
  const mergeMatch = subject.match(/^Merge pull request #(\d+)\b/);
  if (mergeMatch) return Number(mergeMatch[1]);
  return null;
}

function pickCommitAuthor(commit) {
  const authorLogin = commit?.author?.login?.trim() ?? "";
  if (authorLogin && !isMergeQueueOrSystemActor(authorLogin)) {
    return { name: authorLogin, isHuman: !isBotActor(authorLogin) };
  }

  const gitAuthorName = commit?.commit?.author?.name?.trim() ?? "";
  if (
    gitAuthorName &&
    !isMergeQueueOrSystemActor(gitAuthorName) &&
    gitAuthorName.toLowerCase() !== "github"
  ) {
    return { name: gitAuthorName, isHuman: !isBotActor(gitAuthorName) };
  }

  const committerLogin = commit?.committer?.login?.trim() ?? "";
  if (committerLogin && !isBotActor(committerLogin)) {
    return { name: committerLogin, isHuman: true };
  }

  return { name: "", isHuman: false };
}

export async function resolveActor({
  api,
  repository,
  serverUrl = "https://github.com",
  sha,
  actor,
  eventName = "",
}) {
  const originalActor = String(actor ?? "").trim();
  if (!originalActor) return "";
  const normalizedEvent = String(eventName ?? "")
    .trim()
    .toLowerCase();
  // Only resolve HEAD's merged PR / commit author for commit-triggered runs;
  // scheduled or manually dispatched bot runs should not blame an unrelated PR author.
  if (
    normalizedEvent &&
    normalizedEvent !== "push" &&
    normalizedEvent !== "merge_group"
  ) {
    return originalActor;
  }
  if (!isBotActor(originalActor) || !repository || !sha || !api) {
    return originalActor;
  }

  const normalizedServerUrl = String(serverUrl || "https://github.com").replace(
    /\/+$/,
    "",
  );
  let prNumber = null;
  let prUrl = null;
  let prAuthor = "";
  let prAuthorIsHuman = false;

  try {
    const pulls = await api.listCommitPulls(repository, sha);
    const pr = selectAssociatedPullRequest(pulls, sha);
    if (pr?.number) {
      prNumber = pr.number;
      prUrl =
        pr.html_url || `${normalizedServerUrl}/${repository}/pull/${pr.number}`;
    }
    const login = pr?.user?.login?.trim() ?? "";
    if (login && !isMergeQueueOrSystemActor(login)) {
      prAuthor = login;
      prAuthorIsHuman = !isBotActor(login);
    }
  } catch (error) {
    console.warn(
      `Failed to resolve associated PR for ${sha}: ${error?.message ?? error}`,
    );
  }

  let commitAuthor = "";
  let commitAuthorIsHuman = false;

  if (!prAuthorIsHuman || !prNumber) {
    try {
      const commit = await api.getCommit(repository, sha);
      const picked = pickCommitAuthor(commit);
      commitAuthor = picked.name;
      commitAuthorIsHuman = picked.isHuman;

      if (!prNumber) {
        const subjectPr = extractPrNumberFromCommitMessage(
          commit?.commit?.message,
        );
        if (subjectPr) {
          prNumber = subjectPr;
          prUrl = `${normalizedServerUrl}/${repository}/pull/${subjectPr}`;
        }
      }
    } catch (error) {
      console.warn(
        `Failed to resolve commit author for ${sha}: ${error?.message ?? error}`,
      );
    }
  }

  let resolvedAuthor = originalActor;
  if (prAuthorIsHuman) {
    resolvedAuthor = prAuthor;
  } else if (commitAuthorIsHuman) {
    resolvedAuthor = commitAuthor;
  } else if (prAuthor) {
    resolvedAuthor = prAuthor;
  } else if (commitAuthor) {
    resolvedAuthor = commitAuthor;
  }

  if (prNumber && prUrl) {
    return `${resolvedAuthor} (PR #${prNumber}: ${prUrl})`;
  }
  return resolvedAuthor;
}

export function extractJobExcerpt(jobLog) {
  if (!jobLog) return "";
  const lines = String(jobLog).replace(/\r\n/g, "\n").split("\n");

  const cutoffIndex = lines.findIndex(
    (line) => line.includes("##[group]") && POST_JOB_CUTOFF_RE.test(line),
  );
  const bodyLines = cutoffIndex >= 0 ? lines.slice(0, cutoffIndex) : lines;

  let excerptLines = bodyLines
    .filter((line) => line.includes("##[error]"))
    .map((line) => line.replace(/^.*##\[error\]/, ""))
    .filter((line) => !EXIT_CODE_ERROR_RE.test(line))
    .slice(0, 5);

  if (excerptLines.length === 0) {
    excerptLines = bodyLines
      .slice(-80)
      .filter((line) => !RUNNER_NOISE_RE.test(line));
  }

  const cleanedLines = excerptLines
    .map((line) =>
      line.replace(LEADING_TIMESTAMP_RE, "").replace(ANSI_ESCAPE_RE, ""),
    )
    .filter((line) => line.trim() !== "")
    .slice(-8);

  let excerpt = cleanedLines.join("\n");
  if (excerpt.length > MAX_EXCERPT_LEN) {
    excerpt = `…${excerpt.slice(-MAX_EXCERPT_LEN)}`;
  }
  return excerpt;
}

export function normalizeErrorExcerpt(excerpt) {
  return String(excerpt ?? "")
    .toLowerCase()
    .replace(
      /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g,
      "<uuid>",
    )
    .replace(/\d{4}-\d{2}-\d{2}t[0-9:.]+z/g, "<ts>")
    .replace(/\b[0-9a-f]{7,64}\b/g, "<hex>")
    .replace(/\b\d+(?:\.\d+)?(?:ms|s|m)?\b/g, "<num>")
    .replace(/\s+/g, " ")
    .trim()
    .slice(-MAX_EXCERPT_LEN);
}

export function getFailedSteps(job) {
  if (!Array.isArray(job?.steps)) return "";
  return job.steps
    .filter(
      (step) =>
        step?.conclusion === "failure" || step?.conclusion === "cancelled",
    )
    .map((step) => step.name)
    .filter(Boolean)
    .join(", ");
}

export function filterFailedJobs(jobs, { selfJob = "", ignoreJob = "" } = {}) {
  if (!Array.isArray(jobs)) return [];
  return jobs
    .filter(
      (job) =>
        (job?.conclusion === "failure" || job?.conclusion === "cancelled") &&
        job.name !== selfJob &&
        job.name !== ignoreJob,
    )
    .sort(
      (a, b) =>
        Number(a.conclusion !== "failure") - Number(b.conclusion !== "failure"),
    );
}

function makeJobStepKey(jobName, failedSteps) {
  return `${jobName}|${failedSteps}`;
}

function makeJobSignature(jobName, failedSteps, excerpt) {
  return `${jobName}|${failedSteps}|${normalizeErrorExcerpt(excerpt)}`;
}

export async function buildFailureSummary({
  api,
  repository,
  runId,
  selfJob = "",
  ignoreJob = "",
}) {
  let jobs = [];
  try {
    jobs = await api.listRunJobs(repository, runId);
  } catch (error) {
    console.warn(
      `Failed to list jobs for run ${runId}: ${error?.message ?? error}`,
    );
  }

  const failedJobs = filterFailedJobs(jobs, { selfJob, ignoreJob });
  const allJobStepKeys = new Set();
  for (const job of failedJobs) {
    allJobStepKeys.add(makeJobStepKey(job.name, getFailedSteps(job)));
  }

  const topJobs = failedJobs.slice(0, MAX_JOBS);
  const topJobStepKeys = new Set();
  const topSignatures = new Set();
  const entries = [];

  for (const job of topJobs) {
    const failedSteps = getFailedSteps(job);
    topJobStepKeys.add(makeJobStepKey(job.name, failedSteps));
    const displayName =
      job.conclusion === "cancelled"
        ? `${job.name} (cancelled, e.g. timed out)`
        : job.name;

    let jobLog = "";
    try {
      jobLog = await api.getJobLogs(repository, job.id);
    } catch (error) {
      console.warn(
        `Failed to fetch logs for job ${job.id}: ${error?.message ?? error}`,
      );
    }

    const excerpt = extractJobExcerpt(jobLog);
    topSignatures.add(makeJobSignature(job.name, failedSteps, excerpt));

    let entry = failedSteps ? `${displayName} → ${failedSteps}` : displayName;
    if (excerpt) {
      entry = `${entry}:\n${excerpt}`;
    }
    entries.push(entry);
  }

  let reason = entries.join("\n\n");
  if (failedJobs.length > MAX_JOBS) {
    reason = `${reason}\n\n…and ${failedJobs.length - MAX_JOBS} more failed or cancelled job(s)`;
  }
  if (!reason) {
    reason =
      "Unknown (no failed or cancelled job found via the Actions API — check the workflow run)";
  }
  if (reason.length > MAX_REASON_LEN) {
    reason = `${reason.slice(0, MAX_REASON_LEN)}…`;
  }

  return {
    reason,
    failedCount: failedJobs.length,
    allJobStepKeys,
    topJobStepKeys,
    topSignatures,
  };
}

export async function checkBurstDuplicate({
  api,
  repository,
  runId,
  selfJob = "",
  ignoreJob = "",
  dedupeWindowMinutes,
  currentSummary,
  now = Date.now(),
}) {
  const noDup = { deduped: false, matchedRunId: null, matchedRunUrl: null };
  if (
    !dedupeWindowMinutes ||
    dedupeWindowMinutes <= 0 ||
    !currentSummary ||
    currentSummary.failedCount === 0 ||
    currentSummary.topSignatures.size === 0 ||
    !api ||
    !repository ||
    !runId
  ) {
    return noDup;
  }

  try {
    const currentRun = await api.getWorkflowRun(repository, runId);
    const workflowId = currentRun?.workflow_id;
    const headBranch = currentRun?.head_branch;
    if (!workflowId || !headBranch) {
      return noDup;
    }

    const priorRuns = await api.listWorkflowRuns(repository, workflowId, {
      branch: headBranch,
      perPage: 30,
    });
    if (!Array.isArray(priorRuns) || priorRuns.length === 0) {
      return noDup;
    }

    const currentRunNumericId = Number(runId);
    const windowMs = dedupeWindowMinutes * 60 * 1000;
    let inspected = 0;

    for (const run of priorRuns) {
      // Strictly earlier run IDs prevent two concurrent runs from mutually suppressing each other.
      if (Number(run?.id) >= currentRunNumericId) continue;
      if (run?.status !== "completed") continue;
      if (run?.conclusion === "success") {
        // A passing run broke the failure streak; alert on the fresh breakage.
        break;
      }
      if (run?.conclusion !== "failure") continue;

      const runTimeMs = Date.parse(run.updated_at || run.created_at);
      if (!Number.isFinite(runTimeMs) || now - runTimeMs > windowMs) {
        continue;
      }

      if (inspected >= MAX_PRIOR_RUNS) break;
      inspected += 1;

      const priorJobs = await api.listRunJobs(repository, run.id);
      if (selfJob) {
        const priorSelfJob = priorJobs.find((job) => job?.name === selfJob);
        if (!priorSelfJob || priorSelfJob.conclusion !== "success") {
          continue;
        }
        // Only anchor the cooldown on a prior run whose notify job positively logged
        // NOTIFIED_MARKER (fail open on empty/unavailable logs or suppressed runs so
        // missing logs never create a sliding suppression window).
        const priorSelfLog = await api.getJobLogs(repository, priorSelfJob.id);
        if (
          !priorSelfLog.includes(NOTIFIED_MARKER) ||
          priorSelfLog.includes(SUPPRESSED_MARKER)
        ) {
          continue;
        }
      }

      const priorFailedJobs = filterFailedJobs(priorJobs, {
        selfJob,
        ignoreJob,
      });
      if (priorFailedJobs.length === 0) continue;

      const priorAllJobStepKeys = new Set(
        priorFailedJobs.map((job) =>
          makeJobStepKey(job.name, getFailedSteps(job)),
        ),
      );
      const allStepKeysCovered = [...currentSummary.allJobStepKeys].every(
        (key) => priorAllJobStepKeys.has(key),
      );
      if (!allStepKeysCovered) continue;

      // Only compare against the top MAX_JOBS that were actually reported in the prior alert.
      const priorTopJobs = priorFailedJobs.slice(0, MAX_JOBS);
      const priorTopJobStepKeys = new Set(
        priorTopJobs.map((job) =>
          makeJobStepKey(job.name, getFailedSteps(job)),
        ),
      );
      const allTopKeysInPriorTop = [...currentSummary.topJobStepKeys].every(
        (key) => priorTopJobStepKeys.has(key),
      );
      if (!allTopKeysInPriorTop) continue;

      const priorSignatures = new Set();
      for (const priorJob of priorTopJobs) {
        const failedSteps = getFailedSteps(priorJob);
        if (
          !currentSummary.topJobStepKeys.has(
            makeJobStepKey(priorJob.name, failedSteps),
          )
        ) {
          continue;
        }
        const priorLog = await api.getJobLogs(repository, priorJob.id);
        const priorExcerpt = extractJobExcerpt(priorLog);
        priorSignatures.add(
          makeJobSignature(priorJob.name, failedSteps, priorExcerpt),
        );
      }

      const allTopSignaturesMatched = [...currentSummary.topSignatures].every(
        (sig) => priorSignatures.has(sig),
      );
      if (allTopSignaturesMatched) {
        return {
          deduped: true,
          matchedRunId: run.id,
          matchedRunUrl: run.html_url || null,
        };
      }
    }

    return noDup;
  } catch (error) {
    // Fail open: never lose an alert if the GitHub API dedup check errors.
    console.warn(
      `Burst deduplication check failed (failing open): ${error?.message ?? error}`,
    );
    return noDup;
  }
}

export async function prepareNotification({
  api,
  repository,
  serverUrl = "https://github.com",
  runId,
  sha,
  actor,
  eventName = "",
  selfJob = "",
  ignoreJob = "",
  message,
  severity = "CI",
  dedupeWindowMinutes = "",
  now = Date.now(),
}) {
  const formattedMessage = formatMessage(message, severity);
  const effectiveDedupeWindow = resolveDedupeWindowMinutes(
    severity,
    dedupeWindowMinutes,
  );

  const [resolvedActor, failureSummary] = await Promise.all([
    resolveActor({ api, repository, serverUrl, sha, actor, eventName }),
    buildFailureSummary({ api, repository, runId, selfJob, ignoreJob }),
  ]);

  const dedup = await checkBurstDuplicate({
    api,
    repository,
    runId,
    selfJob,
    ignoreJob,
    dedupeWindowMinutes: effectiveDedupeWindow,
    currentSummary: failureSummary,
    now,
  });

  return {
    message: formattedMessage,
    actor: resolvedActor,
    reason: failureSummary.reason,
    shouldNotify: !dedup.deduped,
    deduped: dedup.deduped,
    matchedRunId: dedup.matchedRunId,
    matchedRunUrl: dedup.matchedRunUrl,
    effectiveDedupeWindow,
  };
}

function parseNextLink(linkHeader) {
  if (!linkHeader) return null;
  for (const part of linkHeader.split(",")) {
    const match = part.match(/<([^>]+)>;\s*rel="next"/);
    if (match) return match[1];
  }
  return null;
}

export function createGitHubApi({
  token,
  apiUrl = "https://api.github.com",
  fetchImpl = fetch,
  timeoutMs = 10_000,
}) {
  const baseUrl = String(apiUrl || "https://api.github.com").replace(
    /\/+$/,
    "",
  );

  const authHeaders = {
    Accept: "application/vnd.github+json",
    "X-GitHub-Api-Version": "2022-11-28",
    "User-Agent": "langfuse-notify-slack-failure",
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
  };

  async function requestJson(url) {
    const res = await fetchImpl(url, {
      headers: authHeaders,
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) {
      throw new Error(`GitHub API ${res.status} for ${url}`);
    }
    return {
      data: await res.json(),
      link: res.headers?.get?.("link") ?? null,
    };
  }

  return {
    async listCommitPulls(repository, sha) {
      const { data } = await requestJson(
        `${baseUrl}/repos/${repository}/commits/${sha}/pulls?per_page=10`,
      );
      return Array.isArray(data) ? data : [];
    },

    async getCommit(repository, sha) {
      const { data } = await requestJson(
        `${baseUrl}/repos/${repository}/commits/${sha}`,
      );
      return data;
    },

    async getWorkflowRun(repository, runId) {
      const { data } = await requestJson(
        `${baseUrl}/repos/${repository}/actions/runs/${runId}`,
      );
      return data;
    },

    async listWorkflowRuns(
      repository,
      workflowId,
      { branch, perPage = 20 } = {},
    ) {
      const params = new URLSearchParams({ per_page: String(perPage) });
      if (branch) params.set("branch", branch);
      const { data } = await requestJson(
        `${baseUrl}/repos/${repository}/actions/workflows/${workflowId}/runs?${params}`,
      );
      return Array.isArray(data?.workflow_runs) ? data.workflow_runs : [];
    },

    async listRunJobs(repository, runId) {
      const jobs = [];
      let nextUrl = `${baseUrl}/repos/${repository}/actions/runs/${runId}/jobs?per_page=100`;
      for (let page = 0; page < 10 && nextUrl; page += 1) {
        const { data, link } = await requestJson(nextUrl);
        if (Array.isArray(data?.jobs)) {
          jobs.push(...data.jobs);
        }
        nextUrl = parseNextLink(link);
      }
      return jobs;
    },

    async getJobLogs(repository, jobId) {
      const url = `${baseUrl}/repos/${repository}/actions/jobs/${jobId}/logs`;
      const res = await fetchImpl(url, {
        headers: authHeaders,
        redirect: "manual",
        signal: AbortSignal.timeout(timeoutMs),
      });

      if (res.status >= 300 && res.status < 400) {
        const location = res.headers?.get?.("location");
        if (!location) return "";
        // Signed log URLs live on external storage (e.g. Azure Blob) which rejects GitHub Bearer headers.
        const targetOrigin = new URL(location).origin;
        const apiOrigin = new URL(baseUrl).origin;
        const logRes = await fetchImpl(location, {
          headers: targetOrigin === apiOrigin ? authHeaders : undefined,
          signal: AbortSignal.timeout(timeoutMs),
        });
        if (!logRes.ok) return "";
        return await logRes.text();
      }

      if (!res.ok) return "";
      return await res.text();
    },
  };
}

function writeOutput(outputPath, name, value) {
  if (!outputPath) return;
  const str = String(value ?? "");
  let delimiter = `EOF_${randomBytes(8).toString("hex")}`;
  while (str.includes(delimiter)) {
    delimiter = `EOF_${randomBytes(8).toString("hex")}`;
  }
  appendFileSync(outputPath, `${name}<<${delimiter}\n${str}\n${delimiter}\n`);
}

function isMainModule() {
  if (!process.argv[1]) return false;
  const modulePath = fileURLToPath(import.meta.url);
  if (resolve(process.argv[1]) === modulePath) return true;
  let entryPath;
  try {
    entryPath = realpathSync(process.argv[1]);
  } catch (error) {
    if (error.code === "ENOENT" || error.code === "ENOTDIR") return false;
    throw error;
  }
  return entryPath === realpathSync(modulePath);
}

async function main() {
  const api = createGitHubApi({
    token: process.env.GH_TOKEN || process.env.GITHUB_TOKEN || "",
    apiUrl: process.env.GITHUB_API_URL || "https://api.github.com",
  });

  const result = await prepareNotification({
    api,
    repository: process.env.REPOSITORY || process.env.GITHUB_REPOSITORY || "",
    serverUrl: process.env.GITHUB_SERVER_URL || "https://github.com",
    runId: process.env.RUN_ID || process.env.GITHUB_RUN_ID || "",
    sha: process.env.SHA || process.env.GITHUB_SHA || "",
    actor: process.env.ACTOR || process.env.GITHUB_ACTOR || "",
    eventName: process.env.EVENT_NAME || process.env.GITHUB_EVENT_NAME || "",
    selfJob: process.env.SELF_JOB || process.env.GITHUB_JOB || "",
    ignoreJob: process.env.IGNORE_JOB || "",
    message: process.env.MESSAGE || "",
    severity: process.env.SEVERITY || "CI",
    dedupeWindowMinutes: process.env.DEDUPE_WINDOW_MINUTES || "",
  });

  if (result.deduped) {
    const priorRef = result.matchedRunUrl || `run #${result.matchedRunId}`;
    console.log(
      `::notice::${SUPPRESSED_MARKER} Suppressing duplicate Slack alert — matches recent failed run (${priorRef}) within the ${result.effectiveDedupeWindow}m cooldown window.`,
    );
  } else {
    console.log(NOTIFIED_MARKER);
  }

  const outputPath = process.env.GITHUB_OUTPUT;
  writeOutput(outputPath, "message", result.message);
  writeOutput(outputPath, "actor", result.actor);
  writeOutput(outputPath, "reason", result.reason);
  writeOutput(
    outputPath,
    "should_notify",
    result.shouldNotify ? "true" : "false",
  );
  writeOutput(outputPath, "deduped", result.deduped ? "true" : "false");
}

if (isMainModule()) {
  main().catch((error) => {
    console.error(error);
    process.exitCode = 1;
  });
}
