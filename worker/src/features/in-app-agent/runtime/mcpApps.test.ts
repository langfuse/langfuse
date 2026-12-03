import { describe, expect, it, vi } from "vitest";

import type { InAppAgentMcpAppResult } from "@langfuse/shared/in-app-agent";
import { withMcpAppToolResults } from "./mcpApps";

const result = {
  content: [{ type: "text", text: "summary" }],
  _meta: { widget: { rows: [{ count: 1 }] } },
};

const mcpTool = (meta?: unknown) => ({
  id: "tool",
  inputSchema: {},
  mcp: meta ? { _meta: meta } : undefined,
  execute: vi.fn(async () => result),
});

const context = { agent: { toolCallId: "call-1" } };

describe("withMcpAppToolResults", () => {
  it("keeps _meta out of every tool's model output", () => {
    const tools = withMcpAppToolResults({
      tools: { langfuse_listPrompts: mcpTool() },
      server: "langfuse",
      toolNamePrefix: "langfuse_",
    });
    const tool = tools.langfuse_listPrompts as unknown as {
      toModelOutput: (output: unknown) => unknown;
    };

    expect(tool.toModelOutput(result)).toEqual({
      type: "json",
      value: { content: [{ type: "text", text: "summary" }] },
    });
  });

  it("reports app tool calls with their input and full result", async () => {
    const onAppResult = vi.fn<(app: InAppAgentMcpAppResult) => void>();
    const tools = withMcpAppToolResults({
      tools: {
        langfuse_renderWidget: mcpTool({
          ui: { resourceUri: "ui://langfuse/widget.html" },
        }),
      },
      server: "langfuse",
      toolNamePrefix: "langfuse_",
      onAppResult,
    });

    const output = await (
      tools.langfuse_renderWidget as unknown as {
        execute: (input: unknown, context: unknown) => Promise<unknown>;
      }
    ).execute({ view: "observations", silent: true }, context);

    expect(output).toBe(result);
    expect(onAppResult).toHaveBeenCalledWith({
      toolCallId: "call-1",
      toolName: "langfuse_renderWidget",
      server: "langfuse",
      serverToolName: "renderWidget",
      resourceUri: "ui://langfuse/widget.html",
      toolInput: { view: "observations" },
      result,
    });
  });

  it("reports nothing for tools without a UI resource or a server", async () => {
    const onAppResult = vi.fn();
    const tools = withMcpAppToolResults({
      tools: {
        docs_search: mcpTool({ ui: { resourceUri: "ui://docs/x.html" } }),
      },
      server: null,
      toolNamePrefix: "docs_",
      onAppResult,
    });

    await (
      tools.docs_search as unknown as {
        execute: (input: unknown, context: unknown) => Promise<unknown>;
      }
    ).execute({}, context);

    expect(onAppResult).not.toHaveBeenCalled();
  });
});
