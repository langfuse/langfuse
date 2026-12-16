import assert from "node:assert/strict";
import { test } from "node:test";
import { findMainDuplicate, gateCheckName } from "./main-duplicate-run.mjs";

const sha = "a".repeat(40);
const tree = "b".repeat(40);

const queueRun = (overrides = {}) => ({
  id: 2,
  event: "merge_group",
  status: "in_progress",
  conclusion: null,
  head_sha: sha,
  head_commit: { tree_id: tree },
  check_suite_id: 20,
  ...overrides,
});

const gate = (overrides = {}) => ({
  name: gateCheckName,
  head_sha: sha,
  status: "completed",
  conclusion: "success",
  check_suite: { id: 20 },
  ...overrides,
});

test("main push matches a queue run by its passed gate, not the run conclusion", () => {
  const pushRun = queueRun({ id: 1, event: "push", check_suite_id: 10 });
  const find = (runs, checkRuns) =>
    findMainDuplicate({ runs, checkRuns, runId: 1, sha, tree });

  assert.equal(find([pushRun, queueRun()], [gate()]), 2);

  assert.equal(find([queueRun()], [gate({ conclusion: "failure" })]), null);
  assert.equal(
    find([queueRun()], [gate({ status: "in_progress", conclusion: null })]),
    null,
  );
  assert.equal(find([queueRun()], [gate({ check_suite: { id: 99 } })]), null);
  assert.equal(
    find([queueRun({ head_commit: { tree_id: "c".repeat(40) } })], [gate()]),
    null,
  );
  assert.equal(find([queueRun({ event: "push" })], [gate()]), null);
  assert.equal(find([pushRun], [gate({ check_suite: { id: 10 } })]), null);
  assert.equal(find(undefined, [gate()]), null);
});
