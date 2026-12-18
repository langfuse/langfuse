import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  listPublicTopicFacets: vi.fn(),
  listPublicTopics: vi.fn(),
  listPublicTopicSummaries: vi.fn(),
}));

vi.mock("@/src/features/topics/server/publicApi", () => ({
  listPublicTopicFacets: mocks.listPublicTopicFacets,
  listPublicTopics: mocks.listPublicTopics,
  listPublicTopicSummaries: mocks.listPublicTopicSummaries,
}));

import {
  createHaloAutomationToolPolicy,
  createInAppAgentToolPolicy,
  getInAppAgentMcpAllowedToolNames,
  IN_APP_AGENT_AUTO_MODE_GRANT,
} from "@langfuse/shared/in-app-agent/server/mcpPolicy";
import { IN_APP_AGENT_LANGFUSE_MCP_TOOL_POLICIES } from "@langfuse/shared/in-app-agent";
import { Client, InMemoryTransport } from "@modelcontextprotocol/client";
import { createMcpServer } from "@/src/features/mcp/server/mcpServer";
import {
  mockAuthContext,
  mockKeyContext,
} from "@/src/__tests__/server/mcp-auth-fixtures";
import { topicsFeature } from "@/src/features/mcp/server/topics";
import {
  handleListTopicSummaries,
  handleListTopics,
} from "@/src/features/mcp/server/topics/tools";
import { encodeTopicResultCursor } from "@/src/features/public-api/types/unstable-topics";
import { createStructuredPublicApiError } from "@/src/features/public-api/types/structuredPublicApiError";
import { mockServerContext } from "@/src/__tests__/server/mcp-helpers";

const context = mockServerContext({ projectId: "project-1" });
/** Handlers validate raw MCP arguments, so tests pass them untyped. */
const raw = (input: unknown) => input as never;

describe("Topics MCP tools", () => {
  const writes = [
    "createTopicFacet",
    "updateTopicFacet",
    "testTopicFacet",
    "createLiveTopicMap",
    "createTopicSnapshot",
    "updateTopicMap",
    "refreshTopicMap",
    "deleteTopicMap",
  ];

  beforeEach(() => {
    vi.clearAllMocks();
    mocks.listPublicTopicSummaries.mockResolvedValue({
      window: { from: new Date(), to: new Date() },
      data: [],
      meta: { cursor: null },
    });
  });

  it("uses the current project role for Topics and requires approval for deletion even in auto mode", () => {
    const userAccess = { projectRole: "MEMBER" } as const;
    const member = createInAppAgentToolPolicy({ userAccess });
    const auto = createInAppAgentToolPolicy({
      userAccess,
      alwaysAllowedTools: [IN_APP_AGENT_AUTO_MODE_GRANT],
    });
    const viewer = createInAppAgentToolPolicy({
      userAccess: { projectRole: "VIEWER" },
      alwaysAllowedTools: [
        "langfuse_testTopicFacet",
        "langfuse_deleteTopicMap",
      ],
    });
    const withoutAccess = createInAppAgentToolPolicy({
      userAccess: { projectRole: "NONE" },
      alwaysAllowedTools: [IN_APP_AGENT_AUTO_MODE_GRANT],
    });
    expect([...member.available]).toEqual(expect.arrayContaining(writes));
    for (const { definition } of topicsFeature.tools) {
      const { name } = definition;
      expect(IN_APP_AGENT_LANGFUSE_MCP_TOOL_POLICIES[name].loading).toBe(
        "deferred",
      );
      const read = !writes.includes(name);
      expect(definition.annotations?.readOnlyHint === true, name).toBe(read);
      expect(withoutAccess.available.has(name), name).toBe(false);
      expect(viewer.available.has(name), name).toBe(read);
      expect(member.autoApproved.has(name), name).toBe(read);
      expect(auto.autoApproved.has(name), name).toBe(name !== "deleteTopicMap");
    }
    expect(
      getInAppAgentMcpAllowedToolNames(member, ["testTopicFacet"]),
    ).toEqual(["testTopicFacet"]);
    expect(
      createHaloAutomationToolPolicy(["topics:read"]).available.has(
        "previewTopicMap",
      ),
    ).toBe(false);
    expect(
      createHaloAutomationToolPolicy([
        "topics:read",
        "traces:read",
      ]).available.has("previewTopicMap"),
    ).toBe(true);
  });

  it.each([
    [
      "topics:read",
      topicsFeature.tools.map(({ definition }) => definition.name),
    ],
    ["topics:CUD", writes],
    ["traces:read", ["previewTopicMap", "testTopicFacet"]],
  ] as const)(
    "hides tools and denies direct calls missing %s before validation",
    async (missing, denied) => {
      const actions = ["topics:read", "topics:CUD", "traces:read"] as const;
      const key = mockKeyContext(
        mockAuthContext({
          projectId: context.projectId,
          orgId: context.orgId,
          actions: actions.filter((action) => action !== missing),
        }),
      );
      const server = await createMcpServer({
        ...key,
        selectedToolsets: new Set(["topics"]),
      });
      const client = new Client({ name: "topics", version: "1" });
      const [serverTransport, clientTransport] =
        InMemoryTransport.createLinkedPair();
      await server.connect(serverTransport);
      await client.connect(clientTransport);
      try {
        const names = (await client.listTools()).tools.map(({ name }) => name);
        if (missing !== "topics:read") expect(names).toContain("getTopicFacet");
        if (missing === "topics:CUD")
          expect(names).toContain("previewTopicMap");
        for (const name of denied) {
          expect(names).not.toContain(name);
          await expect(
            client.callTool({ name, arguments: {} }),
          ).rejects.toThrow(missing);
        }
      } finally {
        await client.close();
        await server.close();
      }
    },
  );

  it("rejects mixed, incomplete, batch and unknown arguments before a paid facet test", async () => {
    const tool = topicsFeature.tools.find(
      ({ definition }) => definition.name === "testTopicFacet",
    );
    const trace = { traceId: "t1", startTime: "2026-12-03T15:00:00+01:00" };
    const prompt = "Summarize the refund request.";
    expect(tool).toBeDefined();
    for (const args of [
      {},
      { facetId: "f", prompt },
      { facetId: "f", outputDefinition: null },
      { outputDefinition: {} },
      { prompt, outputDefinition: { unknown: true } },
      {
        prompt,
        outputDefinition: {
          labels: { options: [{ value: "Yes", extra: true }, { value: "No" }] },
        },
      },
      { prompt, traceIds: ["t1", "t2"] },
      { prompt, startTime: "yesterday" },
      { prompt, traceId: ["t1", "t2"] },
      { prompt, version: 1 },
    ]) {
      await expect(
        tool!.handler(raw({ ...trace, ...args }), context),
      ).rejects.toMatchObject({ name: "ZodError" });
    }
  });

  it("validates flat IDs without weakening patch or deletion requirements", async () => {
    const mapId = "live_a";
    const ifRevision = "revision";
    for (const [name, args] of [
      ["getTopicMap", { mapId: "" }],
      ["updateTopicMap", { mapId, ifRevision }],
      ["updateTopicFacet", { facetId: "f", ifRevision }],
      ["deleteTopicMap", { mapId, ifRevision, confirm: false }],
      ["deleteTopicMap", { mapId, confirm: true }],
      ["refreshTopicMap", { mapId, requestId: "r", refreshRequestId: "r" }],
    ] as const) {
      const tool = topicsFeature.tools.find(
        ({ definition }) => definition.name === name,
      );
      await expect(
        tool!.handler(raw(args), context),
        name,
      ).rejects.toMatchObject({
        name: "ZodError",
      });
    }
  });

  it("reads summaries of specific traces with agent-sized defaults", async () => {
    const timestamp = new Date("2026-10-19T10:00:00.000Z");
    const filter = [
      {
        type: "stringOptions",
        column: "traceId",
        operator: "any of",
        value: ["t1", "t2"],
      },
    ];

    await handleListTopicSummaries(
      raw({
        filter,
        fromTimestamp: "2026-10-13T00:00:00.000Z",
        cursor: encodeTopicResultCursor({
          timestamp,
          traceId: "t1",
          facetId: "issues",
        }),
      }),
      context,
    );

    expect(mocks.listPublicTopicSummaries).toHaveBeenCalledWith({
      projectId: "project-1",
      plan: "oss",
      fromTimestamp: new Date("2026-10-13T00:00:00.000Z"),
      filter,
      truncateSummaries: true,
      orderBy: "timestamp.desc",
      limit: 20,
      cursor: { v: 1, timestamp, traceId: "t1", facetId: "issues" },
    });
    await expect(
      handleListTopicSummaries(raw({ limit: 101 }), context),
    ).rejects.toThrow();
  });

  it("lists allowed values in filter errors", async () => {
    mocks.listPublicTopics.mockRejectedValue(
      createStructuredPublicApiError({
        httpCode: 400,
        code: "invalid_query",
        message: 'Unknown filter column "tags".',
        details: { column: "tags", allowedValues: ["facetId", "name"] },
      }),
    );

    await expect(handleListTopics(raw({}), context)).rejects.toThrow(
      'Unknown filter column "tags". Allowed: facetId, name.',
    );
  });
});
