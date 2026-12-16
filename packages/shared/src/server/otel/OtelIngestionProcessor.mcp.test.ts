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

describe("OtelIngestionProcessor error.type statusMessage fallback", () => {
  it("falls back to error.type for statusMessage on ERROR spans without overwriting explicit status messages", async () => {
    const toolErrorBatch = buildMcpToolSpanBatch({
      spanAttributes: [
        { key: "error.type", value: { stringValue: "tool_error" } },
      ],
      status: { code: 2, message: "" },
    });

    const directToolErrors = createProcessor().processToEvent(toolErrorBatch);
    expect(directToolErrors[0]).toMatchObject({
      name: "search_docs",
      type: "TOOL",
      level: "ERROR",
      statusMessage: "tool_error",
    });

    const legacyToolErrors =
      await createProcessor().processToIngestionEvents(toolErrorBatch);
    const legacyTool = legacyToolErrors.find((e) => e.type === "tool-create");
    expect(legacyTool?.body).toMatchObject({
      name: "search_docs",
      level: "ERROR",
      statusMessage: "tool_error",
    });

    const explicitMessageBatch = buildMcpToolSpanBatch({
      spanAttributes: [{ key: "error.type", value: { stringValue: "-32603" } }],
      status: { code: 2, message: "Internal error: upstream timeout" },
    });

    const directExplicit =
      createProcessor().processToEvent(explicitMessageBatch);
    expect(directExplicit[0]).toMatchObject({
      level: "ERROR",
      statusMessage: "Internal error: upstream timeout",
    });

    const nonErrorBatch = buildMcpToolSpanBatch({
      spanAttributes: [
        { key: "error.type", value: { stringValue: "tool_error" } },
      ],
      status: { code: 1, message: "" },
    });

    const directNonError = createProcessor().processToEvent(nonErrorBatch);
    expect(directNonError[0]).toMatchObject({
      level: "DEFAULT",
      statusMessage: "",
    });
  });
});
