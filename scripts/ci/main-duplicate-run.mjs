import { readFileSync, realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";

export const gateCheckName = "all-ci-passed";

// The merge queue merges as soon as the gate check passes, while non-gating
// jobs can keep the queue's workflow run in progress. A main push therefore
// keys on the gate check run of a merge_group run, not on the run conclusion.
// Returns the id of a merge_group run whose gate passed on the same commit and
// tree, or null when no run qualifies or the gate result is not clean.
export function findMainDuplicate({ runs, checkRuns, runId, sha, tree }) {
  if (!Array.isArray(runs) || !Array.isArray(checkRuns)) return null;
  const gatesBySuite = groupGatesBySuite(checkRuns, sha);
  const match = runs.find(
    (run) =>
      isQueueRunFor(run, { runId, sha, tree }) &&
      gatesPassed(gatesBySuite.get(run.check_suite_id)),
  );
  return match?.id ?? null;
}

function groupGatesBySuite(checkRuns, sha) {
  const gatesBySuite = new Map();
  for (const check of checkRuns) {
    const suiteId = check?.check_suite?.id;
    if (check?.name !== gateCheckName || check.head_sha !== sha) continue;
    if (suiteId == null) continue;
    gatesBySuite.set(suiteId, [...(gatesBySuite.get(suiteId) ?? []), check]);
  }
  return gatesBySuite;
}

function isQueueRunFor(run, { runId, sha, tree }) {
  return (
    run?.id !== runId &&
    run?.event === "merge_group" &&
    run.head_sha === sha &&
    run.head_commit?.tree_id === tree
  );
}

function gatesPassed(gates = []) {
  return (
    gates.length > 0 &&
    gates.every(
      (gate) => gate.status === "completed" && gate.conclusion === "success",
    )
  );
}

function isMainModule() {
  if (!process.argv[1]) return false;
  try {
    return (
      realpathSync(process.argv[1]) ===
      realpathSync(fileURLToPath(import.meta.url))
    );
  } catch {
    return false;
  }
}

if (isMainModule()) {
  const [runsFile, checkRunsFile] = process.argv.slice(2);
  const runId = Number(process.env.RUN_ID);
  const { COMMIT_SHA: sha, CURRENT_TREE: tree } = process.env;
  if (
    !runsFile ||
    !checkRunsFile ||
    !Number.isSafeInteger(runId) ||
    !sha ||
    !tree
  ) {
    console.error(
      "Usage: RUN_ID=… COMMIT_SHA=… CURRENT_TREE=… node main-duplicate-run.mjs <runs.json> <check-runs.json>",
    );
    process.exit(2);
  }
  const match = findMainDuplicate({
    runs: JSON.parse(readFileSync(runsFile, "utf8")).workflow_runs,
    checkRuns: JSON.parse(readFileSync(checkRunsFile, "utf8")).check_runs,
    runId,
    sha,
    tree,
  });
  if (match != null) console.log(match);
}
