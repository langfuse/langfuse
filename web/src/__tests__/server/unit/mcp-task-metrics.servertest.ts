import { describe, expect, it, vi } from "vitest";
import { InvalidRequestError, LangfuseNotFoundError } from "@langfuse/shared";
import type * as SharedServer from "@langfuse/shared/src/server";

import {
  createMcpTasksExtension,
  createTaskResult,
  type McpTaskKind,
} from "@/src/features/mcp/core/tasks";
import {
  mockAuthContext,
  mockKeyContext,
} from "@/src/__tests__/server/mcp-auth-fixtures";

const { mockRecordIncrement } = vi.hoisted(() => ({
  mockRecordIncrement: vi.fn(),
}));

vi.mock("@langfuse/shared/src/server", async () => {
  const actual = await vi.importActual<typeof SharedServer>(
    "@langfuse/shared/src/server",
  );
  return { ...actual, recordIncrement: mockRecordIncrement };
});

const now = new Date();
const kind: McpTaskKind = {
  name: "fake",
  action: "prompts:read",
  ttlMs: 60_000,
  pollIntervalMs: 1_000,
  get: async (_context, ref) => {
    if (ref === "missing") throw new LangfuseNotFoundError("gone");
    if (ref === "broken") throw new Error("database down");
    return {
      createdAt: now,
      lastUpdatedAt: now,
      status: "completed",
      result: { content: [] },
    };
  },
  cancel: async () => {
    throw new InvalidRequestError("cannot stop");
  },
};

const context = mockKeyContext(
  mockAuthContext({
    orgId: "org_1",
    projectId: "prj_1",
    actions: ["prompts:read"],
    organizations: [{ orgId: "org_1", projectIds: ["prj_1"] }],
  }),
);

const taskId = (ref: string) =>
  `fake_${Buffer.from(JSON.stringify(["prj_1", ref])).toString("base64url")}`;

describe("MCP task metrics", () => {
  it("counts each task request by kind, operation and outcome", async () => {
    const store = createMcpTasksExtension(context, [kind])!.store;

    await createTaskResult({
      context: { ...context, projectId: "prj_1" },
      request: undefined,
      kind,
      ref: "done",
    });
    await store.get(taskId("done"));
    await store.get(taskId("missing"));
    await store.get("other_abc");
    await expect(store.get(taskId("broken"))).rejects.toThrow();
    await store.update(taskId("done"), {});
    await expect(store.cancel(taskId("done"))).rejects.toThrow();

    expect(
      mockRecordIncrement.mock.calls.filter(
        ([stat]) => stat === "langfuse.mcp.task",
      ),
    ).toEqual(
      [
        ["fake", "create", "inline"],
        ["fake", "get", "completed"],
        ["fake", "get", "not_found"],
        ["unknown", "get", "not_found"],
        ["fake", "get", "error"],
        ["fake", "update", "ok"],
        ["fake", "cancel", "rejected"],
      ].map(([kind, operation, outcome]) => [
        "langfuse.mcp.task",
        1,
        { kind, operation, outcome },
      ]),
    );
  });
});
