import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { findViolations, parseAddedLines } from "./check-diff-rules.mjs";

// Samples are assembled at runtime so this file's own diff stays clean.
const ticket = ["LFE", "1234"].join("-");
const disable = ["eslint", "disable-next-line"].join("-");
const skip = ["it", "skip"].join(".");
const todo = ["test", "todo"].join(".");
const trackerUrl = ["https://linear", "app/x/issue/1"].join(".");

const ruleIds = (lines, approvals) =>
  findViolations(lines, approvals).map(({ rule }) => rule);

test("parses added lines with their new-file line numbers", () => {
  const diff = [
    "diff --git a/web/a.ts b/web/a.ts",
    "--- a/web/a.ts",
    "+++ b/web/a.ts",
    "@@ -3,0 +4,2 @@ export const x = 1;",
    "+const y = 2;",
    "+const z = 3;",
    "@@ -10 +12 @@",
    "-old",
    "+new",
    "diff --git a/gone.ts b/gone.ts",
    "--- a/gone.ts",
    "+++ /dev/null",
    "@@ -1 +0,0 @@",
    "-removed",
  ].join("\n");
  assert.deepEqual(parseAddedLines(diff), [
    { path: "web/a.ts", line: 4, text: "const y = 2;" },
    { path: "web/a.ts", line: 5, text: "const z = 3;" },
    { path: "web/a.ts", line: 12, text: "new" },
  ]);
});

test("a moved file is judged only on the lines its move changed", (t) => {
  const repo = mkdtempSync(join(tmpdir(), "diff-rules-"));
  t.after(() => rmSync(repo, { recursive: true, force: true }));
  const git = (...args) => {
    const result = spawnSync("git", args, { cwd: repo, encoding: "utf8" });
    assert.equal(result.status, 0, result.stderr);
  };
  const body = Array.from({ length: 20 }, (_, i) => `const v${i} = ${i};`);
  git("init", "--quiet");
  git("config", "user.email", "test@example.com");
  git("config", "user.name", "test");
  writeFileSync(join(repo, "a.ts"), [`// ${disable} x`, ...body].join("\n"));
  git("add", ".");
  git("commit", "--quiet", "-m", "base");
  git("mv", "a.ts", "b.ts");
  writeFileSync(
    join(repo, "b.ts"),
    [`// ${disable} x`, ...body, `// ${ticket}`].join("\n"),
  );
  git("commit", "--quiet", "-am", "move");

  const run = spawnSync(
    process.execPath,
    [
      fileURLToPath(new URL("./check-diff-rules.mjs", import.meta.url)),
      "--base",
      "HEAD^1",
    ],
    { cwd: repo, encoding: "utf8" },
  );
  assert.equal(run.status, 1);
  assert.deepEqual(run.stderr.match(/^\S+:\d+: \[[\w-]+\]/gm), [
    "b.ts:22: [ticket-id]",
  ]);
});

test("ticket ids are rejected outside .agents/skills", () => {
  assert.deepEqual(
    ruleIds([
      { path: "web/src/a.ts", line: 1, text: `// see ${ticket}` },
      { path: "docs.md", line: 1, text: trackerUrl },
      { path: ".agents/skills/x/SKILL.md", line: 1, text: `from ${ticket}` },
      { path: "web/src/b.ts", line: 1, text: "const LFE = 1; // LFE-ish" },
      {
        path: ".agents/config.json",
        line: 1,
        text: '"url": "https://mcp.linear.app/mcp",',
      },
    ]),
    ["ticket-id", "ticket-id"],
  );
});

test("unconditional skips are rejected in test files only", () => {
  assert.deepEqual(
    ruleIds([
      { path: "worker/src/a.test.ts", line: 1, text: `${skip}("x", () => {})` },
      { path: "web/src/a.clienttest.ts", line: 1, text: `${todo}("later")` },
      {
        path: "web/src/__tests__/b.ts",
        line: 1,
        text: '  // it("old", () => {',
      },
      {
        path: "web/src/c.test.ts",
        line: 1,
        text: 'it.skipIf(!env.CI)("x", f)',
      },
      {
        path: "web/src/c.test.ts",
        line: 2,
        text: `const maybe = ok ? it : ${skip};`,
      },
      { path: "web/src/c.ts", line: 1, text: `${skip}("not a test file")` },
    ]),
    ["skipped-test", "skipped-test", "skipped-test"],
  );
});

test("lint suppressions need the approval flag", () => {
  const lines = [
    { path: "web/src/a.tsx", line: 1, text: `// ${disable} react/x` },
    { path: "web/oxlint.config.mts", line: 1, text: '"no-console": "off",' },
    { path: "web/src/b.ts", line: 1, text: 'const mode = "off";' },
  ];
  assert.deepEqual(ruleIds(lines), ["lint-suppression", "lint-config-off"]);
  assert.deepEqual(ruleIds(lines, new Set(["lint-suppressions"])), []);
});

test("fixed image heights are rejected in docs but not in READMEs", () => {
  assert.deepEqual(
    ruleIds([
      {
        path: "web/src/features/x/README.md",
        line: 1,
        text: '<img src="a.png" height="300">',
      },
      { path: "docs/a.mdx", line: 1, text: '<img src="a.png" width="600">' },
      {
        path: "README.md",
        line: 1,
        text: '<img src="avatar.png" height="40">',
      },
    ]),
    ["markdown-image-height"],
  );
});
