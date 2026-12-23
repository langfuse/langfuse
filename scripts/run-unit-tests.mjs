import { spawn } from "node:child_process";
import { globSync } from "node:fs";
import { sep } from "node:path";

const serverUnits = "src/__tests__/server/unit/**/*.unit.test.ts";

export function unitTestFiles(pkg, mode, cwd = process.cwd()) {
  const web = pkg === "web";
  const include = ["src/**/*.unit.test.ts"];
  const exclude = [];
  if (web && mode === "test:vitest") {
    return globSync(serverUnits, { cwd }).map(toPosix);
  }
  if (web) {
    include.push(".storybook/docs/**/*.unit.test.ts");
    if (mode === "test-client:vitest") exclude.push(serverUnits);
  }
  return globSync(include, { cwd, exclude }).map(toPosix);
}

function toPosix(file) {
  return file.replaceAll(sep, "/");
}

export function bunWorkers(env = process.env) {
  const limit = Number(env.VITEST_MAX_WORKERS);
  return Number.isInteger(limit) && limit > 0 ? Math.min(limit, 4) : 4;
}

function pnpm(args, env = process.env) {
  return new Promise((resolve, reject) => {
    const child = spawn("pnpm", args, { stdio: "inherit", env });
    child.on("error", reject);
    child.on("exit", (code) => resolve(code ?? 1));
  });
}

async function runBunTests(pkg, mode, args) {
  const files = unitTestFiles(pkg, mode);
  if (!files.length) throw new Error("No Bun unit tests found");

  const command = [
    "dlx",
    "bun@1.5.0",
    "test",
    "--no-env-file",
    "--no-install",
    "--isolate",
    `--parallel=${bunWorkers()}`,
    "--only-failures",
    ...(pkg === "web" ? ["--globals=vitest", "--timeout=30000"] : []),
  ];
  const status = await pnpm([
    ...command,
    ...args,
    // Explicit paths prevent Bun's substring filters from matching dist copies.
    ...files.map((file) => `./${file}`),
  ]);
  if (status || pkg !== "web" || mode !== "test-client:vitest") return status;

  // Run the two environments in sequence so they share the worker cap.
  const clientCommand = [
    ...command,
    "--preload",
    "./src/__tests__/load-test-env.ts",
  ];
  const nodeStatus = await pnpm([
    ...clientCommand,
    "--files-from=bun-node-tests.txt",
  ]);
  if (nodeStatus) return nodeStatus;

  return pnpm([
    ...clientCommand,
    "--environment=jsdom",
    "--preload",
    "@testing-library/jest-dom/vitest",
    "--preload",
    "./src/__tests__/flush-focus-scope-timers.ts",
    "--files-from=bun-jsdom-tests.txt",
  ]);
}

async function main([mode, ...args]) {
  // Filename filters, --changed, coverage and reporters need the full Vitest suite.
  if (mode !== "--unit" && args.length) return pnpm(["run", mode, ...args]);

  const bun = runBunTests(process.env.npm_package_name, mode, args);
  if (mode === "--unit") return bun;

  // CI overlaps the runners. Locally keep their output separate and fail fast.
  if (!process.env.CI && (await bun) !== 0) return 1;
  const vitest = pnpm(["run", mode, "--exclude", "**/*.unit.test.ts"], {
    ...process.env,
    // Nested Vitest server projects do not inherit CLI exclusions.
    VITEST_SKIP_BUN_TESTS: "1",
  });
  const [bunStatus, vitestStatus] = await Promise.all([bun, vitest]);
  return bunStatus || vitestStatus;
}

if (import.meta.main) process.exitCode = await main(process.argv.slice(2));
