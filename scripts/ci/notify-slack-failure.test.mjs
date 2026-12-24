import assert from "node:assert/strict";
import { test } from "node:test";
import { resolveActor, shouldAlertDeploy } from "./notify-slack-failure.mjs";

const push = {
  actor: "github-merge-queue[bot]",
  eventName: "push",
  sha: "abc",
};
const listPulls =
  (...data) =>
  () => ({ data });
const pr = {
  number: 42,
  html_url: "https://github.com/langfuse/langfuse/pull/42",
  merged_at: "2026-12-01",
  merge_commit_sha: push.sha,
  user: { login: "alice" },
};

test("prefers the merged PR for the exact queue commit", async () => {
  const pulls = listPulls({ ...pr, merge_commit_sha: "other", number: 1 }, pr);
  assert.equal(
    await resolveActor(push, pulls),
    `alice (PR #42: ${pr.html_url})`,
  );
});

test("uses the human commit author when a bot opened the PR", async () => {
  const payload = { head_commit: { author: { username: "bob" } } };
  const pulls = listPulls({ ...pr, user: { login: "dependabot[bot]" } });
  assert.equal(
    await resolveActor({ ...push, payload }, pulls),
    `bob (PR #42: ${pr.html_url})`,
  );
});

test("does not attribute human, scheduled or manual runs to HEAD's author", async () => {
  for (const context of [
    { ...push, actor: "bob" },
    { ...push, eventName: "schedule" },
    { ...push, eventName: "workflow_dispatch" },
  ]) {
    assert.equal(await resolveActor(context, listPulls(pr)), context.actor);
  }
});

test("keeps the triggering actor on lookup failure or an unmerged PR", async () => {
  assert.equal(
    await resolveActor(push, async () => {
      throw new Error("API unavailable");
    }),
    push.actor,
  );
  assert.equal(
    await resolveActor(push, listPulls({ ...pr, merged_at: null })),
    push.actor,
  );
});

test("manual deploys ignore feature branches but keep protected refs and rollbacks", async () => {
  const repos = {
    async getBranch({ branch }) {
      if (branch === "feature") return {};
      throw { status: 404 };
    },
    async compareCommitsWithBasehead({ basehead }) {
      return {
        data: { status: basehead === "production...abc" ? "behind" : "ahead" },
      };
    },
  };
  const alert = (ref, sha = "abc", environment = "staging") => {
    const inputs = { ref, environment };
    return shouldAlertDeploy({ payload: { inputs } }, repos, sha);
  };
  assert.equal(await alert("main"), true);
  assert.equal(await alert("refs/heads/production"), true);
  assert.equal(await alert("feature"), false);
  assert.equal(await alert("v4.0.0"), true);
  assert.equal(await alert("topic-tag", "def"), false);
  assert.equal(await alert("v4.0.0", "", "prod-eu"), true);
  assert.equal(await alert("feature", "", "prod-eu"), false);
  assert.equal(await alert("v4.0.0", ""), false);
});
