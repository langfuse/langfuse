import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";

import { createCheckEnv } from "./check.mjs";
import {
  bunWorkers,
  clientTestFiles,
  relatedClients,
  unitTestFiles,
} from "./run-unit-tests.mjs";

const root = join(import.meta.dirname, "..");
const files = execFileSync(
  "git",
  ["ls-files", "-z", "*.test.*", "*.spec.*", "web/src/*.clienttest.*"],
  { cwd: root, encoding: "utf8" },
).split("\0");

test("web tests use a suffix picked up by Bun or Vitest", () => {
  const webTest = /^web\/src\/(?!__e2e__\/).*\.(test|spec)\.tsx?$/;
  const missed = files.filter(
    (f) => webTest.test(f) && !f.endsWith(".unit.test.ts"),
  );
  assert.deepEqual(
    missed,
    [],
    "Use .unit.test.ts or the package's Vitest suffix",
  );
});

test("unit tests keep Vitest imports for filtered and FIPS runs", () => {
  const bunImport =
    /(?:^\s*(?:import|export)\s+(?:[^;]*?\bfrom\s*)?|\b(?:import|require)\s*\(\s*)["']bun:test["']/m;
  const unit =
    /^(web|worker|packages\/shared)\/.*\.(unit\.test\.ts|clienttest\.tsx?)$/;
  const incompatible = files.filter((file) => {
    if (!unit.test(file)) return false;
    const source = readFileSync(join(root, file), "utf8");
    return source.includes("bun:test") && bunImport.test(source);
  });
  assert.deepEqual(incompatible, [], "Import from vitest so both runners work");
});

test("Bun respects the pnpm check worker limit without scaling up to the Vitest CI pool", () => {
  const ci = { VITEST_MAX_WORKERS: "12" };
  assert.equal(bunWorkers(createCheckEnv(ci)), 1);
  assert.equal(bunWorkers(ci), 4);
});

test("web test discovery separates units and client tests and ignores build output", (t) => {
  const cwd = mkdtempSync(join(tmpdir(), "web-tests-"));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const clientUnits = [
    ".storybook/docs/example.unit.test.ts",
    "src/a.unit.test.ts",
  ];
  const clients = [
    ".storybook/docs/example.test.ts",
    ".storybook/docs/nested/example.test.tsx",
    "src/c.clienttest.ts",
    "src/nested/d.clienttest.tsx",
  ];
  const server = "src/__tests__/server/unit/nested/b.unit.test.ts";
  for (const file of [
    ...clientUnits,
    ...clients,
    server,
    "src/__tests__/server/unit/e.clienttest.ts",
    "src/__tests__/server/unit/d.servertest.ts",
    "dist/src/a.unit.test.ts",
    "dist/src/c.clienttest.ts",
    "src/dist/c.clienttest.ts",
    "src/node_modules/dependency/a.unit.test.ts",
    ".storybook/docs/dist/example.test.tsx",
  ]) {
    mkdirSync(dirname(join(cwd, file)), { recursive: true });
    writeFileSync(join(cwd, file), "");
  }

  assert.deepEqual(
    unitTestFiles("web", "test-client:vitest", cwd).sort(),
    clientUnits,
  );
  assert.deepEqual(clientTestFiles(cwd).sort(), clients);
  assert.deepEqual(unitTestFiles("web", "test:vitest", cwd), [server]);
  assert.deepEqual(
    unitTestFiles("web", "--unit", cwd).sort(),
    [...clientUnits, server].sort(),
  );
});

test("client selection falls back on an empty or unmatched graph", () => {
  const tests = ["src/changed.clienttest.tsx", "src/other.clienttest.tsx"];
  const matched = [{ file: join(root, tests[0]) }];
  assert.deepEqual(relatedClients(tests, matched), [tests[0]]);
  assert.deepEqual(relatedClients(tests, []), tests);
  assert.deepEqual(relatedClients(tests, [{ file: "/unknown.ts" }]), tests);
});
