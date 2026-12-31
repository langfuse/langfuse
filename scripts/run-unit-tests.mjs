import { execFile, spawn } from "node:child_process";
import { globSync } from "node:fs";
import { resolve, sep } from "node:path";
import { promisify } from "node:util";

const serverUnitTree = "src/__tests__/server/unit/**";
const storybookUnits = ".storybook/docs/**/*.unit.test.ts";
// Name the hidden Storybook directory explicitly because ** skips dot directories.
const webArtifacts = "{src,.storybook/docs}/**/{node_modules,.next,dist}/**";

export function unitTestFiles(pkg, mode, cwd = process.cwd()) {
  const web = pkg === "web";
  const include = ["src/**/*.unit.test.ts"];
  const exclude = web ? [webArtifacts] : [];
  if (web && mode === "test:vitest") {
    return globSync(`${serverUnitTree}/*.unit.test.ts`, { cwd, exclude }).map(
      toPosix,
    );
  }
  if (web) {
    include.push(storybookUnits);
    if (mode === "test-client:vitest") exclude.push(serverUnitTree);
  }
  return globSync(include, { cwd, exclude }).map(toPosix);
}

export function clientTestFiles(cwd = process.cwd()) {
  return globSync(
    ["src/**/*.clienttest.{ts,tsx}", ".storybook/docs/**/*.test.{ts,tsx}"],
    {
      cwd,
      // Storybook unit files already ran in the first batch.
      exclude: [storybookUnits, serverUnitTree, webArtifacts],
    },
  ).map(toPosix);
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

// Keep the full Bun unit batch for source changes. Some tests scan files
// outside the import graph. Only use Vitest's graph to narrow the jsdom batch.
export function relatedClients(clients, specs) {
  const paths = new Set(specs.map(({ file }) => file));
  const affected = clients.filter((file) => paths.has(resolve(file)));
  return affected.length ? affected : clients;
}

async function changedClients(clients, base) {
  try {
    const { stdout } = await promisify(execFile)(
      "pnpm",
      [
        "exec",
        "vitest",
        "list",
        "--filesOnly",
        "--json",
        "--config",
        "vitest.client.config.mts",
        "--changed",
        base,
      ],
      { encoding: "utf8" },
    );
    return relatedClients(clients, JSON.parse(stdout));
  } catch {
    console.warn(
      "Could not resolve client dependencies. Running all client tests.",
    );
    return clients;
  }
}

function selectClients(selected, units) {
  const clients = clientTestFiles();
  if (!clients.length) throw new Error("No web client tests found");
  if (selected) {
    const matches = clients.filter((file) => selected.includes(file));
    if (units.length + matches.length !== selected.length)
      throw new Error("Undiscovered client test");
    return matches;
  }
  if (
    process.env.GITHUB_EVENT_NAME === "pull_request" &&
    process.env.CI_CLIENT_BASE
  ) {
    return changedClients(clients, process.env.CI_CLIENT_BASE);
  }
  return clients;
}

async function runBunTests(pkg, mode, args, selected) {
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
  const units = selected
    ? files.filter((file) => selected.includes(file))
    : files;
  // Discover client dependencies while Bun runs the unit batch.
  const clientBatch =
    mode === "test-client:vitest" ? selectClients(selected, units) : undefined;
  if (selected && !clientBatch && units.length !== selected.length)
    throw new Error("Undiscovered Bun test");
  // Explicit paths prevent Bun's substring filters from matching dist copies.
  const status = units.length
    ? await pnpm([...command, ...args, ...units.map((file) => `./${file}`)])
    : 0;
  if (status || !clientBatch) return status;

  const clients = await clientBatch;
  if (!clients.length) return 0;
  console.log("Selected client tests:", clients.length);

  // Tests marked @vitest-environment node override the jsdom default.
  return pnpm([
    ...command,
    "--environment=jsdom",
    "--preload",
    "./src/__tests__/bun-client-setup.ts",
    ...clients.map((file) => `./${file}`),
  ]);
}

async function main([mode, ...args]) {
  // Filename filters, --changed, coverage and reporters need the full Vitest suite.
  if (mode !== "--unit" && args.length) return pnpm(["run", mode, ...args]);

  const selected =
    process.env.GITHUB_EVENT_NAME === "pull_request" &&
    ["web", "worker"].includes(process.env.npm_package_name) &&
    process.env.CI_TEST_FILES
      ? JSON.parse(process.env.CI_TEST_FILES)
      : undefined;
  if (selected && mode !== "test-client:vitest") {
    if (selected.every((file) => file.endsWith(".unit.test.ts")))
      return runBunTests(process.env.npm_package_name, mode, args, selected);
    return pnpm(["run", mode, ...selected]);
  }
  const bun = runBunTests(process.env.npm_package_name, mode, args, selected);
  if (mode === "--unit" || mode === "test-client:vitest") return bun;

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
