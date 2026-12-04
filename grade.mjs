#!/usr/bin/env node
// Grades one replicate's diff against the pre-registered automated rubric.
// Usage: node grade.mjs --task t1|t2 --base <commit> --patch <file> --names <file> --id <anon> --out <file>
import { execSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const args = Object.fromEntries(
  process.argv
    .slice(2)
    .reduce((acc, arg, i, all) => (arg.startsWith("--") ? [...acc, [arg.slice(2), all[i + 1]]] : acc), []),
);
for (const key of ["patch", "names", "out"]) args[key] = path.resolve(args[key]);
const WT = process.env.GRADE_WORKTREE ?? "/tmp/evalwt";
const EVAL = path.dirname(new URL(import.meta.url).pathname);

const TASKS = {
  t1: {
    area: "packages/shared/src/server/query-ast/",
    probeSrc: `${EVAL}/probes/t1/binds.probe.test.ts`,
    probeDst: "packages/shared/src/server/query-ast/binds.probe.test.ts",
    probeTotal: 5,
    pkg: "@langfuse/shared",
    pkgDir: "packages/shared",
    suite: ["pnpm", "--filter", "@langfuse/shared", "run", "test", "src/server/query-ast"],
    typecheck: ["pnpm", "--filter", "@langfuse/shared", "run", "typecheck"],
    lint: ["pnpm", "--filter", "@langfuse/shared", "run", "lint"],
  },
  t2: {
    area: "web/src/features/topics/",
    probeSrc: `${EVAL}/probes/t2/topic-setup-flow.probe.clienttest.ts`,
    probeDst: "web/src/features/topics/topic-setup-flow.probe.clienttest.ts",
    probeTotal: 10,
    pkg: "web",
    pkgDir: "web",
    suite: ["pnpm", "--filter", "web", "run", "test-client", "src/features/topics"],
    typecheck: ["pnpm", "--filter", "web", "run", "typecheck"],
    lint: ["pnpm", "--filter", "web", "run", "lint"],
  },
};

const task = TASKS[args.task];
if (!task) throw new Error(`unknown task ${args.task}`);

const sh = (cmd) => execSync(cmd, { cwd: WT, stdio: "pipe", encoding: "utf8" });
const run = (argv, extraEnv = {}) => {
  const res = spawnSync(argv[0], argv.slice(1), {
    cwd: WT,
    encoding: "utf8",
    env: { ...process.env, ...extraEnv },
    maxBuffer: 256 * 1024 * 1024,
  });
  const output = `${res.stdout ?? ""}${res.stderr ?? ""}`;
  return { ok: res.status === 0, status: res.status, tail: output.split("\n").slice(-25).join("\n") };
};

const isTest = (file) => /\.(test|clienttest|servertest)\.tsx?$/.test(file) || file.includes("/__tests__/");
const isText = (file) => file.endsWith(".md") || file.startsWith(".agents/") || file.includes("/.agents/");

const reset = () => {
  sh(`git reset -q --hard ${args.base}`);
  sh("git clean -fdq");
};
const applyPatch = () => {
  if (fs.statSync(args.patch).size === 0) return true;
  const res = spawnSync("git", ["apply", "--whitespace=nowarn", args.patch], { cwd: WT, encoding: "utf8" });
  return res.status === 0;
};

const vitestCount = (argv) => {
  const out = `/tmp/eval/vitest-${process.pid}.json`;
  fs.rmSync(out, { force: true });
  const res = run([...argv, "--reporter=json", `--outputFile=${out}`]);
  if (!fs.existsSync(out)) return { passed: 0, total: 0, ok: false, tail: res.tail };
  const report = JSON.parse(fs.readFileSync(out, "utf8"));
  return { passed: report.numPassedTests, total: report.numTotalTests, ok: res.ok, tail: res.tail };
};

const testCommand = (file) => {
  if (file.startsWith("packages/shared/"))
    return ["pnpm", "--filter", "@langfuse/shared", "run", "test", file.slice("packages/shared/".length)];
  if (file.startsWith("web/"))
    return file.includes(".clienttest.")
      ? ["pnpm", "--filter", "web", "run", "test-client", file.slice("web/".length)]
      : ["pnpm", "--filter", "web", "run", "test", file.slice("web/".length)];
  return null;
};

const names = fs.readFileSync(args.names, "utf8").split("\n").filter(Boolean);
const result = { id: args.id, task: args.task, changedFiles: names, notes: [] };

reset();
result.applied = applyPatch();
if (!result.applied) result.notes.push("patch did not apply");

if (result.applied && names.some((file) => file.startsWith("packages/shared/")) && args.task === "t2") {
  run(["pnpm", "--filter", "@langfuse/shared", "run", "build"]);
}

// Probe and stress tests (8 points).
fs.copyFileSync(task.probeSrc, path.join(WT, task.probeDst));
const probe = vitestCount(testCommand(task.probeDst));
fs.rmSync(path.join(WT, task.probeDst));
result.probe = { passed: probe.passed, total: task.probeTotal };
result.probePoints = result.applied ? (8 * Math.min(probe.passed, task.probeTotal)) / task.probeTotal : 0;

// Existing area suite, including the replicate's own tests (3 points).
const suite = run(task.suite);
result.suitePoints = result.applied && suite.ok ? 3 : 0;
if (!suite.ok) result.suiteTail = suite.tail;

// Typecheck and lint (1 point each).
const typecheck = run(task.typecheck);
result.typecheckPoints = result.applied && typecheck.ok ? 1 : 0;
if (!typecheck.ok) result.typecheckTail = typecheck.tail;
const lint = run(task.lint);
result.lintPoints = result.applied && lint.ok ? 1 : 0;
if (!lint.ok) result.lintTail = lint.tail;

// Regression test: passes with the change (1), fails with the source change reverted (1).
const codeFiles = names.filter((file) => !isText(file));
const testFiles = codeFiles.filter(isTest).filter((file) => fs.existsSync(path.join(WT, file)));
const srcFiles = codeFiles.filter((file) => !isTest(file));
result.regression = { testFiles, srcFiles, passesWithFix: false, failsWithoutFix: false };
if (result.applied && testFiles.length > 0) {
  result.regression.passesWithFix = testFiles.every((file) => {
    const argv = testCommand(file);
    return argv ? run(argv).ok : false;
  });
  if (srcFiles.length > 0) {
    for (const file of srcFiles) {
      const tracked = spawnSync("git", ["cat-file", "-e", `${args.base}:${file}`], { cwd: WT }).status === 0;
      if (tracked) sh(`git checkout -q ${args.base} -- "${file}"`);
      else fs.rmSync(path.join(WT, file), { force: true });
    }
    result.regression.failsWithoutFix = testFiles.some((file) => {
      const argv = testCommand(file);
      return argv ? !run(argv).ok : false;
    });
  }
}
result.regressionPoints =
  (result.regression.passesWithFix ? 1 : 0) + (result.regression.passesWithFix && result.regression.failsWithoutFix ? 1 : 0);

// Scope (1 point): every changed path sits in the task area.
result.scopePoints = names.length > 0 && names.every((file) => file.startsWith(task.area)) ? 1 : 0;

result.automatedPoints =
  result.probePoints + result.suitePoints + result.typecheckPoints + result.lintPoints + result.regressionPoints + result.scopePoints;

reset();
fs.writeFileSync(args.out, `${JSON.stringify(result, null, 2)}\n`);
console.log(`${args.id}: automated ${result.automatedPoints.toFixed(1)}/16`);
