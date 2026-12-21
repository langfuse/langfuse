import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";

import { unitTestFiles } from "./run-unit-tests.mjs";

test("web client and server partition the Bun suite without picking up Vitest or build output", (t) => {
  const cwd = mkdtempSync(join(tmpdir(), "web-tests-"));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const clients = [
    ".storybook/docs/example.unit.test.ts",
    "src/a.unit.test.ts",
  ];
  const server = "src/__tests__/server/unit/nested/b.unit.test.ts";
  for (const file of [
    ...clients,
    server,
    "src/c.clienttest.ts",
    "src/__tests__/server/unit/d.servertest.ts",
    "dist/src/a.unit.test.ts",
  ]) {
    mkdirSync(dirname(join(cwd, file)), { recursive: true });
    writeFileSync(join(cwd, file), "");
  }

  assert.deepEqual(
    unitTestFiles("web", "test-client:vitest", cwd).sort(),
    clients,
  );
  assert.deepEqual(unitTestFiles("web", "test:vitest", cwd), [server]);
  assert.deepEqual(
    unitTestFiles("web", "--unit", cwd).sort(),
    [...clients, server].sort(),
  );
});
