import { EventType } from "@ag-ui/core";
import { describe, expect, it } from "vitest";

import {
  buildInAppAgentMcpAppResultEvent,
  getMcpAppResourceUri,
  isMcpAppOnlyTool,
  parseInAppAgentMcpAppResultEvent,
  toInAppAgentMcpAppToolResult,
  toModelVisibleMcpToolResult,
  toModelVisibleMcpToolResultContent,
  type InAppAgentMcpAppResult,
} from "./mcpApps";

const app: InAppAgentMcpAppResult = {
  toolCallId: "call-1",
  toolName: "langfuse_renderWidget",
  server: "langfuse",
  serverToolName: "renderWidget",
  resourceUri: "ui://langfuse/widget.html",
  toolInput: { view: "observations" },
  result: {
    content: [{ type: "text", text: "summary" }],
    _meta: { widget: { rows: [{ count: 1 }] } },
  },
};

describe("MCP App tool metadata", () => {
  it("reads the resource URI from _meta.ui and the legacy flat key", () => {
    expect(getMcpAppResourceUri({ ui: { resourceUri: "ui://a/b.html" } })).toBe(
      "ui://a/b.html",
    );
    expect(getMcpAppResourceUri({ "ui/resourceUri": "ui://a/c.html" })).toBe(
      "ui://a/c.html",
    );
  });

  it("ignores tools without a ui:// resource", () => {
    expect(getMcpAppResourceUri(undefined)).toBeUndefined();
    expect(
      getMcpAppResourceUri({ ui: { resourceUri: "https://x" } }),
    ).toBeUndefined();
  });

  it("detects app-only visibility", () => {
    expect(isMcpAppOnlyTool({ ui: { visibility: ["app"] } })).toBe(true);
    expect(isMcpAppOnlyTool({ ui: { visibility: ["model", "app"] } })).toBe(
      false,
    );
    expect(isMcpAppOnlyTool({ ui: {} })).toBe(false);
  });
});

describe("model-visible MCP results", () => {
  it("drops _meta from a CallToolResult", () => {
    expect(
      toModelVisibleMcpToolResult({
        content: [{ type: "text", text: "summary" }],
        _meta: { widget: { rows: [] } },
      }),
    ).toEqual({ content: [{ type: "text", text: "summary" }] });
  });

  it("leaves other values alone", () => {
    const value = { _meta: { kept: true } };
    expect(toModelVisibleMcpToolResult(value)).toBe(value);
    expect(toModelVisibleMcpToolResult("text")).toBe("text");
  });

  it("drops _meta from a persisted JSON result", () => {
    expect(
      toModelVisibleMcpToolResultContent(
        JSON.stringify({ content: [], _meta: { rows: [1, 2] } }),
      ),
    ).toBe(JSON.stringify({ content: [] }));
    expect(toModelVisibleMcpToolResultContent("not json _meta")).toBe(
      "not json _meta",
    );
  });
});

describe("MCP App result events", () => {
  it("round-trips through a CUSTOM event", () => {
    const event = buildInAppAgentMcpAppResultEvent(app);
    expect(event.type).toBe(EventType.CUSTOM);
    expect(event.toolCallId).toBe("call-1");
    expect(parseInAppAgentMcpAppResultEvent(event)).toEqual(app);
  });

  it("rejects other events and malformed values", () => {
    expect(
      parseInAppAgentMcpAppResultEvent({
        type: EventType.CUSTOM,
        name: "langfuse_tool_approval",
        value: app,
      }),
    ).toBeUndefined();
    expect(
      parseInAppAgentMcpAppResultEvent({
        ...buildInAppAgentMcpAppResultEvent(app),
        value: { ...app, resourceUri: "https://not-a-ui-resource" },
      }),
    ).toBeUndefined();
  });

  it("wraps a structuredContent-only output back into a result", () => {
    expect(toInAppAgentMcpAppToolResult({ total: 3 })).toEqual({
      content: [{ type: "text", text: '{"total":3}' }],
      structuredContent: { total: 3 },
    });
    expect(toInAppAgentMcpAppToolResult("text")).toBeUndefined();
  });
});
