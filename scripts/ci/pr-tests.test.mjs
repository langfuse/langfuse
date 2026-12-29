import assert from "node:assert/strict";
import test from "node:test";
import { parseChanges, planTests } from "./pr-tests.mjs";

test("keep shared and downstream coverage across package and runtime boundaries", () => {
  const view = "web/src/features/topics/TopicGroupsMenu.tsx";
  const worker = "worker/src/features/topics/worker.ts";
  for (const files of [
    [],
    [view, "packages/shared/src/server/queues.ts"],
    [view, worker],
    ["ee/src/auth.ts"],
    ["pnpm-lock.yaml"],
    ["scripts/run-unit-tests.mjs"],
    [".github/workflows/pipeline.yml"],
    ["packages/shared/prisma/schema.prisma"],
  ])
    assert.deepEqual(planTests(files), {}, files.join(", "));

  const ui = planTests([view]);
  assert.ok(ui.skip.includes("tests-worker"));
  assert.ok(!ui.skip.includes("tests-shared"));
  assert.ok(!ui.skip.includes("tests-web-client"));
  assert.ok(!ui.skip.includes("e2e-tests"));
  assert.deepEqual(ui.docker, ["web"]);
  assert.ok(ui.related);
  assert.ok(ui.skip.includes("tests-web"));
  for (const file of [
    "web/src/components/ItemBadge.tsx",
    "web/.storybook/storybook-flat-story-titles.ts",
    "web/src/features/billing/server/billing.tsx",
    "web/src/features/billing/invoice.servertest.tsx",
    "web/src/features/foo/__tests__/fixture.tsx",
  ])
    assert.ok(!planTests([file]).skip.includes("tests-web"), file);
  assert.ok(
    !planTests([
      "web/src/features/billing/invoice.servertest.tsx",
    ]).skip.includes("e2e-server-tests"),
  );
  const server = planTests(["web/src/features/topics/server/topicsRouter.ts"]);
  assert.ok(!server.skip.includes("tests-web"));
  assert.ok(!server.skip.includes("tests-shared"));
  assert.ok(server.skip.includes("build-storybook"));
  const queue = planTests([worker]);
  assert.ok(queue.skip.includes("tests-web-client"));
  assert.ok(!queue.skip.includes("tests-web"));
  assert.ok(!queue.skip.includes("tests-shared"));
  assert.deepEqual(queue.docker, ["worker"]);
});

test("narrow standalone specs, never helpers or provider suites", () => {
  const spec = "web/src/__tests__/server/datasets.servertest.ts";
  const server = planTests([spec]);
  assert.deepEqual(server.files, [spec.slice(4)]);
  assert.ok(server.skip.includes("test-docker-build"));
  assert.ok(server.skip.includes("tests-web-client"));
  assert.ok(!server.skip.includes("tests-web"));
  assert.equal(
    planTests([spec, "web/src/__tests__/fixtures/topics.ts"]).files,
    undefined,
  );
  const worker = "worker/src/__tests__/evalService.test.ts";
  assert.deepEqual(planTests([worker]).files, [worker.slice(7)]);
  assert.equal(
    planTests(["worker/src/__tests__/llmConnections.test.ts"]).files,
    undefined,
  );
});

test("a standalone Rust change still exercises its own build", () => {
  const { skip } = planTests(["ai-gateway/src/telemetry/mod.rs"]);
  assert.ok(skip.includes("test-docker-build"));
  assert.ok(skip.includes("tests-worker"));
  assert.ok(!skip.includes("tests-ai-gateway"));
});

test("a missing file, deleted path or unrepresentable diff runs the entire suite", () => {
  const view = "web/src/components/Example.tsx";
  const entry = "M\0" + view + "\0";
  assert.deepEqual(parseChanges(entry, 1), [view]);
  assert.deepEqual(parseChanges(entry, 2), []);
  assert.deepEqual(
    parseChanges(entry + "D\0packages/shared/src/feature.ts\0", 2),
    [],
  );
  assert.deepEqual(
    parseChanges("A\0web/src/components/view\nnext.tsx\0", 1),
    [],
  );
});

test("Bun-only worker and server subsets stay on Bun", () => {
  const worker = planTests(["worker/src/features/example.unit.test.ts"]);
  assert.deepEqual(worker.files, ["src/features/example.unit.test.ts"]);
  assert.ok(worker.bunOnly);
  assert.ok(!worker.skip.includes("tests-worker"));
  const server = planTests([
    "web/src/__tests__/server/unit/example.unit.test.ts",
  ]);
  assert.ok(server.bunOnly);
  assert.ok(!server.skip.includes("tests-web"));
});
