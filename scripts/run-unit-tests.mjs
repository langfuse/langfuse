import { spawnSync } from "node:child_process";
import { globSync } from "node:fs";
import { sep } from "node:path";

// Paths are relative to each Vitest project's test.dir. Only select suites
// that run without services, Vite transforms or Vitest's module mocks.
const suites = {
  "@langfuse/shared": {
    dir: "src",
    include: [
      "interfaces/*.test.ts",
      "utils/*.test.ts",
      "utils/normalized-io/**/*.test.ts",
    ],
  },
  worker: {
    dir: "src",
    include: ["__tests__/chatml/adapters/*.test.ts"],
  },
  web: {
    dir: ".",
    include: [
      "src/features/traces/components/AdvancedJsonViewer/utils/*.clienttest.ts",
    ],
    flags: ["--globals=vitest", "--timeout=30000"],
  },
};

function run(command, args) {
  const { status, error } = spawnSync(command, args, { stdio: "inherit" });
  if (error) throw error;
  if (status !== 0) process.exit(status ?? 1);
}

const [mode, ...args] = process.argv.slice(2);
const unitOnly = mode === "--unit";

// Vitest owns filename filters, --changed, coverage, reporters and the
// Node FIPS runs. Forward their arguments without narrowing the file set.
if (!unitOnly && args.length) {
  run("pnpm", ["run", mode, ...args]);
} else {
  const { dir, include, flags = [] } = suites[process.env.npm_package_name];
  const files = globSync(include, { cwd: dir }).map((file) =>
    file.replaceAll(sep, "/"),
  );
  if (!files.length) throw new Error("No Bun unit tests found");

  // Explicit ./ paths include nonstandard .clienttest.ts names and prevent
  // Bun's substring filters from also matching compiled copies in dist.
  run("pnpm", [
    "dlx",
    "bun@1.5.0",
    "test",
    "--no-env-file",
    "--no-install",
    "--isolate",
    "--only-failures",
    ...flags,
    ...args,
    ...files.map((file) => (dir === "." ? `./${file}` : `./${dir}/${file}`)),
  ]);
  if (!unitOnly) {
    run("pnpm", ["run", mode, ...files.flatMap((file) => ["--exclude", file])]);
  }
}
