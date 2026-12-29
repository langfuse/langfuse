import { execFileSync } from "node:child_process";
import { appendFileSync, lstatSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const storybook = ["tests-storybook", "build-storybook"];
const tools = ["tests-eslint-plugin", "tests-in-app-agent-sandbox-runtime"];
const independent = [...tools, "tests-ai-gateway"];
const web = [
  "tests-web",
  "tests-web-client",
  ...storybook,
  "e2e-tests",
  "e2e-server-tests",
];
const serverSpec = /^web\/src\/__tests__\/server\/.+\.servertest\.tsx?$/;
const clientSpec =
  /^web\/src\/(?!__e2e__\/|__tests__\/server\/).+\.(?:clienttest\.tsx?|unit\.test\.ts)$/;
const workerSpec = /^worker\/src\/.+\.test\.ts$/;
const serverUnit = /^web\/src\/__tests__\/server\/unit\/.+\.unit\.test\.ts$/;
const appJobs = [...web, "tests-worker", "test-docker-build"];

// Only narrow self-contained changes. Mixed packages, shared code and
// unknown paths keep the full pipeline. Shared tests always run.
export function planTests(files) {
  if (!files.length) return {};
  const only = (pattern) => files.every((file) => pattern.test(file));
  if (only(/^ai-gateway\//)) return { skip: [...tools, ...appJobs] };
  if (
    only(
      /^(?:README\.md|CONTRIBUTING\.md|AGENTS\.md|\.github\/workflows\/[^/]+(?:\.lock\.yml|\.md))$/,
    )
  ) {
    return { skip: [...independent, ...appJobs] };
  }

  // Bypass production builds only for standalone specs. Fixtures and setup
  // modules can affect any number of suites. Worker providers run separately.
  const bunOnly = only(/\.unit\.test\.ts$/);
  let suite;
  if (only(serverSpec) || only(serverUnit)) suite = "tests-web";
  if (only(clientSpec)) suite = "tests-web-client";
  if (
    only(workerSpec) &&
    (bunOnly || !files.some((file) => file.endsWith(".unit.test.ts"))) &&
    !files.some((file) =>
      /\/(llmConnections|topicsLlmProviders)\.test\.ts$/.test(file),
    )
  ) {
    suite = "tests-worker";
  }
  if (suite) {
    return {
      skip: [...independent, ...appJobs.filter((job) => job !== suite)],
      files: files.map((file) => file.slice(file.indexOf("/") + 1)),
      bunOnly,
    };
  }
  if (only(/^worker\/(?:src\/|AGENTS\.md$)/)) {
    // Web integration tests consume rows written asynchronously by the worker.
    return {
      skip: [...independent, ...storybook, "tests-web-client"],
      docker: ["worker"],
    };
  }
  if (only(/^web\/(?:src|public|\.storybook)\//)) {
    const skip = [...independent, "tests-worker"];
    const related =
      only(/^web\/src\/(components|features)\/.+\.(?:tsx?|module\.css)$/) &&
      !files.some((file) =>
        /\/(?:server|__tests__|fixtures)\/|\.servertest\.|\.d\.ts$/.test(file),
      );
    // Server suites import design-system components and Storybook helpers.
    if (related && only(/^web\/src\/features\/.+\.(?:tsx|module\.css)$/)) {
      skip.push("tests-web", "e2e-server-tests");
    } else if (
      only(
        /^web\/src\/(?:server\/|pages\/api\/|features\/[^/]+\/server\/|__tests__\/server\/)/,
      )
    ) {
      skip.push(...storybook);
    }
    return { skip, docker: ["web"], related };
  }
  return {};
}

// Checkout is the PR merge commit. Diff its first parent so the plan applies
// to the tested tree, even if the PR is updated while this run is in flight.
export function readChanges(base, count) {
  if (!/^[0-9a-f]{40}$/.test(base) || !(count > 0 && count < 3000)) return [];
  const git = (...args) => execFileSync("git", args, { encoding: "utf8" });
  if (git("rev-parse", "HEAD^1").trim() !== base) return [];
  const files = parseChanges(
    git("diff", "--no-renames", "--name-status", "-z", base, "HEAD"),
    count,
  );
  for (const file of files) {
    if (!lstatSync(file).isFile()) return [];
    // Web's in-source Vitest project runs in the server job, even for TSX.
    if (
      file.startsWith("web/src/features/") &&
      file.endsWith(".tsx") &&
      readFileSync(file, "utf8").includes("import.meta.vitest")
    )
      return [];
  }
  return files;
}

export function parseChanges(diff, count) {
  const changes = diff.split("\0");
  // The paths also have to fit in a single environment variable for the runner.
  if (changes.length !== 2 * count + 1 || diff.length > 64 * 1024) return [];
  const files = [];
  for (let i = 0; i < changes.length - 1; i += 2) {
    // Deletions (including the old side of renames) have no current import graph.
    if (!["A", "M"].includes(changes[i]) || !/^[\w./-]+$/.test(changes[i + 1]))
      return [];
    files.push(changes[i + 1]);
  }
  return files;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { PR_BASE_SHA, PR_FILE_COUNT, GITHUB_OUTPUT } = process.env;
  let plan = {};
  try {
    plan = planTests(readChanges(PR_BASE_SHA, Number(PR_FILE_COUNT)));
  } catch {
    console.warn("Could not verify the PR diff. Running all jobs.");
  }
  const { GITHUB_JOB, CI_IMAGE } = process.env;
  const skipImage =
    GITHUB_JOB === "test-docker-build" &&
    ["web", "worker"].includes(CI_IMAGE) &&
    plan.docker &&
    !plan.docker.includes(CI_IMAGE);
  if (plan.skip?.includes(GITHUB_JOB) || skipImage) {
    appendFileSync(GITHUB_OUTPUT, "run=false\n");
  }
  console.log("PR test plan", plan);
  for (const [key, value] of Object.entries(plan)) {
    appendFileSync(GITHUB_OUTPUT, key + "=" + JSON.stringify(value) + "\n");
  }
}
