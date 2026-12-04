import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  readlinkSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const createFixture = (t) => {
  const root = mkdtempSync(join(tmpdir(), "agent-sync-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  assertSuccess(spawnSync("git", ["init", "--quiet"], { cwd: root }));
  symlinkSync(
    fileURLToPath(new URL("../../node_modules", import.meta.url)),
    join(root, "node_modules"),
  );
  const write = (path, contents) => {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), contents);
  };
  write(
    ".agents/config.json",
    readFileSync(new URL("../../.agents/config.json", import.meta.url)),
  );
  write(".agents/AGENTS.md", "# Repository instructions\n");
  write(".agents/skills/example/SKILL.md", "# Example skill\n");
  write("web/AGENTS.md", "# Web instructions\n");
  write("web/src/feature/AGENTS.md", "# Feature instructions\n");
  mkdirSync(join(root, "scripts/agents"), { recursive: true });
  copyFileSync(
    new URL("./sync-agent-shims.mjs", import.meta.url),
    join(root, "scripts/agents/sync-agent-shims.mjs"),
  );
  const run = (...args) =>
    spawnSync(
      process.execPath,
      [join(root, "scripts/agents/sync-agent-shims.mjs"), ...args],
      { encoding: "utf8" },
    );
  return { root, write, run };
};

const assertSuccess = (result) => {
  assert.equal(result.status, 0, result.error?.message ?? result.stderr);
};

test("sync keeps root and nested instructions in AGENTS.md without translation", (t) => {
  const { root, run } = createFixture(t);
  assertSuccess(run());
  assertSuccess(run());
  assertSuccess(run("--check", "--check-paths"));

  assert.equal(readlinkSync(join(root, "AGENTS.md")), ".agents/AGENTS.md");
  for (const directory of ["", "web", "web/src/feature"]) {
    assert.ok(!readdirSync(join(root, directory)).includes("CLAUDE.md"));
  }
  assert.equal(
    readlinkSync(join(root, ".claude/skills/example")),
    "../../.agents/skills/example",
  );
  const mcp = JSON.parse(readFileSync(join(root, ".mcp.json"), "utf8"));
  assert.ok(mcp.mcpServers["langfuse-docs"]);
});

test("nested guidance paths are validated only when requested", (t) => {
  const { write, run } = createFixture(t);
  write("web/src/feature/AGENTS.md", "Read `scripts/agents/missing.mjs`.\n");
  assertSuccess(run());
  assertSuccess(run("--check"));

  const result = run("--check", "--check-paths");
  assert.equal(result.status, 1);
  assert.match(
    result.stderr,
    /Broken path reference in web\/src\/feature\/AGENTS.md/,
  );

  write("scripts/agents/missing.mjs", "// Referenced file.\n");
  assertSuccess(run("--check", "--check-paths"));
});

test("instructions outside AGENTS.md and skills are rejected", (t) => {
  const { root, write, run } = createFixture(t);
  assertSuccess(run());
  write("web/.agents/skills/vendor/SKILL.md", "# Vendor skill\n");
  write("web/.agents/skills/vendor/AGENTS.md", "# Compiled rules\n");
  write("worker/CLAUDE.md", "# Worker\n");
  write(".cursor/rules/style.mdc", "Use tabs.\n");

  const result = run("--check", "--check-paths");
  assert.equal(result.status, 1);
  for (const path of [
    "web/.agents/skills/vendor/AGENTS.md",
    "worker/CLAUDE.md",
    ".cursor/rules",
  ]) {
    assert.match(
      result.stderr,
      new RegExp(`Misplaced agent instructions in ${path}`),
    );
  }

  for (const path of [
    "web/.agents/skills/vendor/AGENTS.md",
    "worker/CLAUDE.md",
    ".cursor/rules/style.mdc",
  ]) {
    rmSync(join(root, path));
  }
  rmSync(join(root, ".cursor/rules"), { recursive: true });
  write(".gitignore", ".claude/worktrees\n");
  write(".claude/worktrees/old/.git", "gitdir: elsewhere\n");
  write(
    ".claude/worktrees/old/web/.agents/skills/vendor/AGENTS.md",
    "# Compiled rules\n",
  );
  assertSuccess(run("--check", "--check-paths"));
});

test("always-loaded guidance is held to the configured budgets", (t) => {
  const { root, write, run } = createFixture(t);
  const config = JSON.parse(
    readFileSync(join(root, ".agents/config.json"), "utf8"),
  );
  config.guidance = {
    budgets: {
      rootAgentsBytes: 40,
      nestedAgentsBytes: 40,
      skillDescriptionChars: 20,
      totalSkillDescriptionChars: 30,
    },
  };
  write(".agents/config.json", JSON.stringify(config));
  write(
    ".agents/skills/example/SKILL.md",
    "---\nname: example\ndescription: |\n  Use for examples.\n---\n# Example\n",
  );
  assertSuccess(run());
  assertSuccess(run("--check", "--check-paths"));

  write(".agents/AGENTS.md", "x".repeat(41));
  write("web/AGENTS.md", "x".repeat(41));
  write(
    ".agents/skills/other/SKILL.md",
    "---\nname: other\ndescription: Use when anything at all happens.\n---\n",
  );
  assertSuccess(run());
  const result = run("--check", "--check-paths");
  assert.equal(result.status, 1);
  assert.match(
    result.stderr,
    /\.agents\/AGENTS\.md is 41 bytes; the budget is 40/,
  );
  assert.match(result.stderr, /web\/AGENTS\.md is 41 bytes/);
  assert.match(
    result.stderr,
    /\.agents\/skills\/other has a 33-character description/,
  );
  assert.match(
    result.stderr,
    /Skill descriptions total 50 characters; the budget is 30/,
  );
  assert.doesNotMatch(result.stderr, /skills\/example has/);
});

test("agent guidance keeps each paragraph and list item on one line", (t) => {
  const { write, run } = createFixture(t);
  const wideTable = `| a | ${"b".repeat(120)} |\n| - | - |\n| c | d |\n`;
  write("web/AGENTS.md", `# Web\n\n- One item on one line.\n\n${wideTable}`);
  assertSuccess(run());
  assertSuccess(run("--check", "--check-paths"));

  write(
    "web/AGENTS.md",
    "# Web\n\nA paragraph\nwrapped twice\nby hand.\n\n- An item\n  wrapped once.\n",
  );
  const result = run("--check", "--check-paths");
  assert.equal(result.status, 1);
  assert.match(result.stderr, /Hard-wrapped prose in web\/AGENTS\.md: 3 /);
});
