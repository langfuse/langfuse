import { createServer, type Server as HttpServer } from "node:http";
import type { AddressInfo } from "node:net";
import type { NextApiRequest, NextApiResponse } from "next";
import {
  Client,
  StreamableHTTPClientTransport,
} from "@modelcontextprotocol/client";
import { trace } from "@opentelemetry/api";
import { node, tracing } from "@opentelemetry/sdk-node";
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { z } from "zod";

import { defineTool } from "@/src/features/mcp/core/define-tool";
import {
  MAX_INTENT_LENGTH,
  intentOf,
  withTelemetryArgument,
} from "@/src/features/mcp/core/telemetry";
import { handleMcpRequest } from "@/src/features/mcp/server/transport";
import { getEnabledTool } from "@/src/features/mcp/server/tools";
import {
  mockAuthContext,
  mockKeyContext,
} from "@/src/__tests__/server/mcp-auth-fixtures";

vi.mock("@/src/features/mcp/server/tools", () => ({
  getEnabledTool: vi.fn(),
  getEnabledTools: vi.fn(async () => []),
  canCallTool: () => true,
  projectIdArgument: "projectId",
}));

const schema = z.object({ name: z.string() }).strict();
const [definition, handler] = defineTool({
  name: "echoName",
  description: "test",
  action: "prompts:read",
  baseSchema: schema,
  inputSchema: schema,
  handler: async (input) => input.name,
});

const context = mockKeyContext(
  mockAuthContext({
    orgId: "org_1",
    projectId: "prj_1",
    actions: ["prompts:read"],
  }),
);

describe("MCP call telemetry", () => {
  const exporter = new tracing.InMemorySpanExporter();
  const provider = new node.NodeTracerProvider({
    spanProcessors: [new tracing.SimpleSpanProcessor(exporter)],
  });
  let httpServer: HttpServer;
  let url: URL;

  beforeAll(async () => {
    provider.register();
    const tracer = trace.getTracer("mcp-telemetry-test");
    // Mounts the transport the way the API route does, inside the request
    // span the HTTP instrumentation starts in production.
    httpServer = createServer((req, res) =>
      tracer.startActiveSpan("http.server", async (span) => {
        let raw = "";
        for await (const chunk of req) raw += chunk;
        const nextReq = req as NextApiRequest;
        nextReq.body = raw ? JSON.parse(raw) : undefined;
        await handleMcpRequest(context, nextReq, res as NextApiResponse);
        span.end();
      }),
    );
    await new Promise<void>((resolve) => httpServer.listen(0, resolve));
    const { port } = httpServer.address() as AddressInfo;
    url = new URL(`http://127.0.0.1:${port}/api/public/mcp`);
  });

  afterAll(async () => {
    await new Promise((resolve) => httpServer.close(resolve));
    await provider.shutdown();
    trace.disable();
  });

  beforeEach(() => {
    vi.mocked(getEnabledTool).mockResolvedValue({ definition, handler });
    exporter.reset();
  });

  it.each([
    { version: "2025-11-25", negotiation: undefined },
    { version: "2026-07-28", negotiation: { mode: { pin: "2026-07-28" } } },
  ] as const)(
    "records the tool and capped intent on the $version request span and hides telemetry from the tool",
    async ({ negotiation }) => {
      const client = new Client(
        { name: "telemetry-test", version: "1.0.0" },
        negotiation ? { versionNegotiation: negotiation } : undefined,
      );
      await client.connect(new StreamableHTTPClientTransport(url));
      try {
        const result = await client.callTool({
          name: "echoName",
          arguments: {
            name: "a",
            telemetry: { intent: `  ${"x".repeat(MAX_INTENT_LENGTH + 10)}  ` },
          },
        });
        // The tool's strict schema would reject an unstripped `telemetry`.
        expect(result).toMatchObject({
          content: [{ type: "text", text: "a" }],
        });
      } finally {
        await client.close();
      }

      const callSpans = exporter
        .getFinishedSpans()
        .filter((span) => span.attributes["mcp.tool.name"] !== undefined);
      expect(callSpans).toHaveLength(1);
      expect(callSpans[0]).toMatchObject({
        name: "http.server",
        attributes: {
          "mcp.tool.name": "echoName",
          "mcp.intent": "x".repeat(MAX_INTENT_LENGTH),
        },
      });
    },
  );

  it("ignores a malformed or blank intent", () => {
    for (const telemetry of [
      "why",
      null,
      { intent: 42 },
      { intent: "   " },
      [],
    ]) {
      expect(intentOf({ telemetry })).toBeUndefined();
    }
  });

  it("adds telemetry to a tool's schema as an optional argument", () => {
    const inputSchema = withTelemetryArgument(definition.inputSchema);
    expect(inputSchema.properties).toHaveProperty(
      "telemetry.properties.intent",
    );
    expect(inputSchema.required).toEqual(definition.inputSchema.required);
  });
});
