import { describe, expect, it } from "vitest";

import { restoreProviderExecutedToolCalls } from "./providerToolReplay";

describe("restoreProviderExecutedToolCalls", () => {
  it("replays a stored provider tool call and result as a provider-executed pair", () => {
    const toolReferences = [
      { type: "tool_reference", toolName: "langfuse_listTraces" },
    ];
    // What @ag-ui/mastra and Mastra build from the stored AG-UI events of an
    // earlier run: the provider tool looks like a client call with a text result.
    const replayedPrompt = [
      { role: "user", content: [{ type: "text", text: "find traces" }] },
      {
        role: "assistant",
        content: [
          { type: "text", text: "Searching." },
          {
            type: "tool-call",
            toolCallId: "srvtoolu_1",
            toolName: "toolSearch",
            input: { query: "traces" },
          },
          {
            type: "tool-call",
            toolCallId: "toolu_2",
            toolName: "langfuse_listTraces",
            input: {},
          },
        ],
      },
      {
        role: "tool",
        content: [
          {
            type: "tool-result",
            toolCallId: "srvtoolu_1",
            toolName: "toolSearch",
            output: { type: "text", value: JSON.stringify(toolReferences) },
            input: { query: "traces" },
          },
          {
            type: "tool-result",
            toolCallId: "toolu_2",
            toolName: "langfuse_listTraces",
            output: { type: "text", value: '{"data":[]}' },
            input: {},
          },
        ],
      },
    ];
    const tools = [
      { type: "function", name: "langfuse_listTraces", inputSchema: {} },
      {
        type: "provider",
        name: "toolSearch",
        id: "anthropic.tool_search_bm25_20251119",
        args: {},
      },
    ];

    const result = restoreProviderExecutedToolCalls({
      prompt: replayedPrompt,
      tools,
    });

    expect(result.prompt).toEqual([
      replayedPrompt[0],
      {
        role: "assistant",
        content: [
          { type: "text", text: "Searching." },
          {
            type: "tool-call",
            toolCallId: "srvtoolu_1",
            toolName: "toolSearch",
            input: { query: "traces" },
            providerExecuted: true,
          },
          {
            type: "tool-result",
            toolCallId: "srvtoolu_1",
            toolName: "toolSearch",
            output: { type: "json", value: toolReferences },
          },
          {
            type: "tool-call",
            toolCallId: "toolu_2",
            toolName: "langfuse_listTraces",
            input: {},
          },
        ],
      },
      { role: "tool", content: [replayedPrompt[2].content[1]] },
    ]);
  });
});
