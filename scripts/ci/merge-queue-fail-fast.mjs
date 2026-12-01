import { realpathSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { requiredJobs } from "./merge-gate.mjs";

// Every job `all-ci-passed` needs; a failure of any of them fails the gate.
const gateNeeds = new Set([
  ...requiredJobs,
  "pre-job",
  "llm-connections-filter",
  "validate-v3-release-tag",
]);

// Jobs whose `name:` in pipeline.yml is not `<job id>` or `<job id> (...)`.
const displayNameAliases = { "typecheck and native checks": "typecheck" };

const failedConclusions = new Set(["failure", "cancelled", "timed_out"]);

export function gateJobForName(name) {
  if (displayNameAliases[name]) return displayNameAliases[name];
  const id = name.replace(/ \(.*\)$/, "");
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

// Never fails the job: the gate decides the outcome, this only shortens it.
async function watch() {
  const run = `/repos/${process.env.GITHUB_REPOSITORY}/actions/runs/${process.env.GITHUB_RUN_ID}`;
  const intervalMs = 10_000;
  let consecutiveErrors = 0;
  for (;;) {
    try {
      const { jobs } = await github(`${run}/jobs?filter=latest&per_page=100`);
      consecutiveErrors = 0;
      const failed = firstGateFailure(jobs);
      if (failed) {
        console.log(`${failed.name}: ${failed.conclusion}; cancelling run`);
        await github(`${run}/cancel`, "POST");
        return;
      }
      if (gateHasStarted(jobs)) {
        console.log("all-ci-passed has started; nothing to cancel");
        return;
      }
    } catch (error) {
      console.log(`::warning::Fail-fast lookup failed: ${error.message}`);
      if (++consecutiveErrors >= 5) return;
    }
    await new Promise((done) => setTimeout(done, intervalMs));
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
