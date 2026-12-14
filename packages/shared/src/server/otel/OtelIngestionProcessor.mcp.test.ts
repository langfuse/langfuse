import { describe, it, expect, vi } from "vitest";

vi.mock("../redis/redis", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../redis/redis")>()),
  redis: { set: vi.fn().mockResolvedValue("OK") },
}));

import {
  OtelIngestionProcessor,
  type ResourceSpan,
} from "./OtelIngestionProcessor";

const createProcessor = () =>
  new OtelIngestionProcessor({
    projectId: "test-project-mcp",
    publicKey: "pk-test",
    sdkName: "opentelemetry",
    sdkVersion: "2.0.0",
  });

type OtelAttribute = {
  key: string;
  value: Record<string, unknown>;
};

const buildMcpToolSpanBatch = (params: {
  spanName?: string;
  spanAttributes?: OtelAttribute[];
  status?: { code?: number; message?: string };
  parentSpanId?: Buffer;
}): ResourceSpan[] => [
  {
    resource: {
      attributes: [
        { key: "service.name", value: { stringValue: "docs-mcp-server" } },
      ],
    },
    scopeSpans: [
      {
        scope: { name: "@modelcontextprotocol/server", version: "2.0.0" },
        spans: [
          {
            traceId: Buffer.from("0123456789abcdef0123456789abcdef", "hex"),
            spanId: Buffer.from("0123456789abcdef", "hex"),
            ...(params.parentSpanId
              ? { parentSpanId: params.parentSpanId }
              : {}),
            name: params.spanName ?? "tools/call search_docs",
            kind: 2,
            startTimeUnixNano: "1752384000000000000",
            endTimeUnixNano: "1752384001000000000",
            attributes: [
              {
                key: "mcp.method.name",
                value: { stringValue: "tools/call" },
              },
              {
                key: "mcp.protocol.version",
                value: { stringValue: "2025-11-25" },
              },
              {
                key: "gen_ai.operation.name",
                value: { stringValue: "execute_tool" },
              },
              {
                key: "gen_ai.tool.name",
                value: { stringValue: "search_docs" },
              },
              ...(params.spanAttributes ?? []),
            ],
            status: params.status ?? {},
          },
        ],
      },
    ],
  },
];

describe("OtelIngestionProcessor MCP semantic conventions", () => {
  it("maps native MCP tools/call spans including mcp.session.id and tool I/O across direct and legacy paths", async () => {
    const batch = buildMcpToolSpanBatch({
      spanAttributes: [
        {
          key: "mcp.session.id",
          value: { stringValue: "mcp-sess-123" },
        },
        {
          key: "gen_ai.tool.call.arguments",
          value: { stringValue: JSON.stringify({ query: "otel tracing" }) },
        },
        {
          key: "gen_ai.tool.call.result",
          value: {
            stringValue: JSON.stringify({
              content: [{ type: "text", text: "Found 3 docs" }],
            }),
          },
        },
      ],
    });

    const directEvents = createProcessor().processToEvent(batch);
    expect(directEvents).toHaveLength(1);
    expect(directEvents[0]).toMatchObject({
      name: "search_docs",
      type: "TOOL",
      sessionId: "mcp-sess-123",
      level: "DEFAULT",
      statusMessage: null,
      input: JSON.stringify({ query: "otel tracing" }),
      output: JSON.stringify({
        content: [{ type: "text", text: "Found 3 docs" }],
      }),
    });
    expect(directEvents[0].metadata).toMatchObject({
      attributes: expect.objectContaining({
        "mcp.method.name": "tools/call",
        "mcp.protocol.version": "2025-11-25",
        "mcp.session.id": "mcp-sess-123",
      }),
    });

    const legacyEvents =
      await createProcessor().processToIngestionEvents(batch);
    const trace = legacyEvents.find((e) => e.type === "trace-create");
    const tool = legacyEvents.find((e) => e.type === "tool-create");
    expect(trace?.body.sessionId).toBe("mcp-sess-123");
    expect(tool?.body).toMatchObject({
      name: "search_docs",
      level: "DEFAULT",
      statusMessage: null,
      input: JSON.stringify({ query: "otel tracing" }),
      output: JSON.stringify({
        content: [{ type: "text", text: "Found 3 docs" }],
      }),
    });
  });

  it("prefers explicit session attributes over mcp.session.id", () => {
    const batch = buildMcpToolSpanBatch({
      spanAttributes: [
        { key: "mcp.session.id", value: { stringValue: "mcp-sess" } },
        { key: "gen_ai.conversation.id", value: { stringValue: "conv-sess" } },
      ],
    });

    const directEvents = createProcessor().processToEvent(batch);
    expect(directEvents[0].sessionId).toBe("conv-sess");
  });

  it("does not populate sessionId from mcp.session.id on child MCP spans in direct or legacy paths", async () => {
    const childBatch = buildMcpToolSpanBatch({
      parentSpanId: Buffer.from("fedcba9876543210", "hex"),
      spanAttributes: [
        { key: "mcp.session.id", value: { stringValue: "mcp-child-sess" } },
      ],
    });

    const directEvents = createProcessor().processToEvent(childBatch);
    expect(directEvents).toHaveLength(1);
    expect(directEvents[0].sessionId).toBeUndefined();
    expect(directEvents[0].metadata).toMatchObject({
      attributes: expect.objectContaining({
        "mcp.session.id": "mcp-child-sess",
      }),
    });

    const legacyEvents =
      await createProcessor().processToIngestionEvents(childBatch);
    const trace = legacyEvents.find((e) => e.type === "trace-create");
    expect(trace?.body.sessionId).toBeUndefined();
    expect(legacyEvents.find((e) => e.type === "tool-create")).toBeDefined();

    const childWithTraceUpdateBatch = buildMcpToolSpanBatch({
      parentSpanId: Buffer.from("fedcba9876543210", "hex"),
      spanAttributes: [
        { key: "mcp.session.id", value: { stringValue: "mcp-child-sess" } },
        {
          key: "langfuse.trace.tags",
          value: { arrayValue: { values: [{ stringValue: "mcp" }] } },
        },
      ],
    });
    const legacyUpdatedEvents = await createProcessor().processToIngestionEvents(
      childWithTraceUpdateBatch,
    );
    const updatedTrace = legacyUpdatedEvents.find(
      (e) => e.type === "trace-create",
    );
    expect(updatedTrace?.body.sessionId).toBeUndefined();
  });

  it("falls back to error.type for statusMessage on MCP tool_error spans without overwriting explicit status messages", async () => {
    const toolErrorBatch = buildMcpToolSpanBatch({
      spanAttributes: [
        { key: "error.type", value: { stringValue: "tool_error" } },
      ],
      status: { code: 2, message: "" },
    });

    const directToolErrors = createProcessor().processToEvent(toolErrorBatch);
    expect(directToolErrors[0]).toMatchObject({
      level: "ERROR",
      statusMessage: "tool_error",
    });

    const legacyToolErrors =
      await createProcessor().processToIngestionEvents(toolErrorBatch);
    const legacyTool = legacyToolErrors.find((e) => e.type === "tool-create");
    expect(legacyTool?.body).toMatchObject({
      level: "ERROR",
      statusMessage: "tool_error",
    });

    const explicitMessageBatch = buildMcpToolSpanBatch({
      spanAttributes: [
        { key: "error.type", value: { stringValue: "-32603" } },
      ],
      status: { code: 2, message: "Internal error: upstream timeout" },
    });

    const directExplicit =
      createProcessor().processToEvent(explicitMessageBatch);
    expect(directExplicit[0]).toMatchObject({
      level: "ERROR",
      statusMessage: "Internal error: upstream timeout",
    });
  });
});
