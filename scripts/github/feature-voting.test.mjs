import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

// Execute the same inline script as actions/github-script, without a token.
const workflow = readFileSync(
  new URL("../../.github/workflows/feature-voting.yml", import.meta.url),
  "utf8",
);
const script = workflow.split("script: |\n")[1];
const AsyncFunction = (async () => {}).constructor;
const run = new AsyncFunction("github", "context", "core", script);

const issue = {
  number: 1,
  state: "open",
  labels: [{ name: "feature" }],
  body: "Keep my formatting.  \r\n\r\n```js\r\n1 + 2\r\n```\r\n\r\n```inline code```",
};

async function preview(candidates, current = [candidates].flat()) {
  const updates = [];
  const issues = {
    get: async ({ issue_number }) => ({
      data: current.find((item) => item.number === issue_number),
    }),
    update: async (patch) => updates.push(patch),
  };
  const scheduled = Array.isArray(candidates);
  await run(
    { rest: { issues }, paginate: async () => candidates },
    {
      eventName: scheduled ? "schedule" : "issues",
      payload: scheduled ? {} : { issue: candidates },
      repo: { owner: "example", repo: "example" },
    },
    { warning: () => {} },
  );
  return updates;
}

test("keep the author's text and exactly one voting footer after edits", async () => {
  const [{ body }] = await preview(issue);
  assert.ok(body.startsWith(issue.body));
  assert.match(body, /### Voting\s+.*👍.*👎/);
  const footer = body.slice(issue.body.length);
  for (const extra of ["", footer]) {
    const edited = { ...issue, body: body + extra + "\r\nMore context" };
    const [moved] = await preview(edited);
    assert.equal(moved.body, issue.body + "\r\nMore context" + footer);
  }
  assert.deepEqual(await preview([{ ...issue, body }]), []);
});

test("reconcile only open feature issues and recheck before writing", async () => {
  const candidates = [
    { ...issue, body: null },
    { ...issue, number: 2, pull_request: {} },
    { ...issue, number: 3, state: "closed" },
    { ...issue, number: 4, labels: [{ name: "feature-other" }] },
    { ...issue, number: 5 },
    { ...issue, number: 6 },
  ];
  const current = structuredClone(candidates);
  current[4].body = "A concurrent edit";
  current[5].labels = [];
  const updates = await preview(candidates, current);
  assert.deepEqual(
    updates.map((patch) => patch.issue_number),
    [1],
  );
  assert.match(updates[0].body, /### Voting/);
});

test("leave ambiguous or oversized issue bodies untouched", async () => {
  const [{ body }] = await preview([issue]);
  const unsafe = [
    "```text\nunfinished",
    "<!-- unfinished",
    "<details>\nHidden text",
    body.replace("### Voting", "Edited by author"),
    "### Voting\n\nThis is the author's own voting section.",
    "a".repeat(65_530),
  ];
  assert.deepEqual(
    await preview(unsafe.map((body, number) => ({ ...issue, number, body }))),
    [],
  );
});
