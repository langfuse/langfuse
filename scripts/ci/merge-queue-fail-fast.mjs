import { realpathSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { requiredJobs } from "./merge-gate.mjs";

// Every job `all-ci-passed` needs; a failure of any of them fails the gate.
export const gateNeeds = new Set([
  ...requiredJobs,
  "pre-job",
  "llm-connections-filter",
  "validate-v3-release-tag",
  "tests-fips",
]);

// Jobs whose `name:` in pipeline.yml is not `<job id>`, `<job id> (...)` or,
// for reusable workflows, `<job id> / ...`.
const displayNameAliases = { "typecheck and native checks": "typecheck" };

const failedConclusions = new Set(["failure", "cancelled", "timed_out"]);

export function gateJobForName(name) {
  if (displayNameAliases[name]) return displayNameAliases[name];
  const id = name.replace(/ \/ .*$/, "").replace(/ \(.*\)$/, "");
  return gateNeeds.has(id) ? id : null;
}

export function firstGateFailure(jobs) {
  return (
    jobs.find(
      (job) =>
        job.status === "completed" &&
        failedConclusions.has(job.conclusion) &&
        gateJobForName(job.name) !== null,
    ) ?? null
  );
}

export function gateHasStarted(jobs) {
  return jobs.some(
    (job) =>
      job.name === "all-ci-passed" &&
      ["in_progress", "completed"].includes(job.status),
  );
}

async function github(path, method = "GET") {
  const response = await fetch(`${process.env.GITHUB_API_URL}${path}`, {
    method,
    headers: {
      Accept: "application/vnd.github+json",
      Authorization: `Bearer ${process.env.GH_TOKEN}`,
      "X-GitHub-Api-Version": "2022-11-28",
    },
    signal: AbortSignal.timeout(10_000),
  });
  if (!response.ok) throw new Error(`${method} ${path}: ${response.status}`);
  return method === "GET" ? response.json() : null;
}

// The merge queue fails a group whose checks take longer than this, so
// watching past it saves nothing. Keep the job's timeout-minutes above it.
const watchLimitMs = 60 * 60_000;

// Never fails the job: the gate decides the outcome, this only shortens it.
export async function watch({
  api = github,
  run = `/repos/${process.env.GITHUB_REPOSITORY}/actions/runs/${process.env.GITHUB_RUN_ID}`,
  sleep = () => new Promise((done) => setTimeout(done, 10_000)),
  now = Date.now,
} = {}) {
  const deadline = now() + watchLimitMs;
  let lookupErrors = 0;
  let cancelErrors = 0;
  for (; ; await sleep()) {
    if (now() >= deadline) {
      console.log("Merge-queue check timeout reached; stopping");
      return;
    }
    let jobs;
    try {
      ({ jobs } = await api(`${run}/jobs?filter=latest&per_page=100`));
      lookupErrors = 0;
    } catch (error) {
      console.log(`::warning::Fail-fast lookup failed: ${error.message}`);
      if (++lookupErrors >= 5) return;
      continue;
    }
    if (gateHasStarted(jobs)) {
      console.log("all-ci-passed has started; nothing to cancel");
      return;
    }
    const failed = firstGateFailure(jobs);
    if (!failed) continue;
    console.log(`${failed.name}: ${failed.conclusion}; cancelling run`);
    try {
      await api(`${run}/cancel`, "POST");
      return;
    } catch (error) {
      console.log(`::warning::Fail-fast cancel failed: ${error.message}`);
      if (++cancelErrors >= 3) return;
    }
  }
}

function isMainModule() {
  if (!process.argv[1]) return false;
  try {
    return (
      realpathSync(resolve(process.argv[1])) ===
      realpathSync(fileURLToPath(import.meta.url))
    );
  } catch {
    return false;
  }
}

if (isMainModule()) await watch();
