import { describe, expect, it } from "vitest";
import {
  ChatMessageRole,
  ChatMessageType,
  type ChatMessageWithId,
} from "@langfuse/shared";

import {
  extractPlaygroundVariables,
  getFinalMessages,
  getLeftoverPlaygroundVariables,
} from "./playgroundVariables";

describe("playground trace literal braces handling", () => {
  it("ignores {{...}} in trace messages when extracting variables", () => {
    const messages: ChatMessageWithId[] = [
      {
        id: "trace-msg-1",
        type: ChatMessageType.User,
        role: ChatMessageRole.User,
        content: "Explain this Go template: {{expr}} and {{.Values.foo}}",
        skipVariableExtraction: true,
      },
      {
        id: "prompt-msg-1",
        type: ChatMessageType.User,
        role: ChatMessageRole.User,
        content: "Answer in {{language}}",
      },
    ];

    expect(extractPlaygroundVariables(messages)).toEqual(["language"]);
  });

  it("keeps literal {{...}} in trace messages unchanged and strips skipVariableExtraction", () => {
    const messages: ChatMessageWithId[] = [
      {
        id: "trace-msg-1",
        type: ChatMessageType.User,
        role: ChatMessageRole.User,
        content: "Keep {{expr}} literal",
        skipVariableExtraction: true,
      },
      {
        id: "prompt-msg-1",
        type: ChatMessageType.User,
        role: ChatMessageRole.User,
        content: "Replace {{expr}} here",
      },
    ];

    const finalMessages = getFinalMessages(
      [{ name: "expr", value: "REPLACED", isUsed: true }],
      messages,
      [],
    );

    expect(finalMessages).toEqual([
      {
        id: "trace-msg-1",
        type: ChatMessageType.User,
        role: ChatMessageRole.User,
        content: "Keep {{expr}} literal",
      },
      {
        id: "prompt-msg-1",
        type: ChatMessageType.User,
        role: ChatMessageRole.User,
        content: "Replace REPLACED here",
      },
    ]);
    expect("skipVariableExtraction" in finalMessages[0]!).toBe(false);
    expect(getLeftoverPlaygroundVariables(finalMessages, messages)).toEqual([]);
  });

  it("still flags unreplaced variables in normal playground messages", () => {
    const messages: ChatMessageWithId[] = [
      {
        id: "trace-msg-1",
        type: ChatMessageType.User,
        role: ChatMessageRole.User,
        content: "Trace literal {{expr}}",
        skipVariableExtraction: true,
      },
      {
        id: "prompt-msg-1",
        type: ChatMessageType.User,
        role: ChatMessageRole.User,
        content: "Normal {{unfilled}}",
      },
    ];

    const finalMessages = getFinalMessages([], messages, []);

    expect(getLeftoverPlaygroundVariables(finalMessages, messages)).toEqual([
      "unfilled",
    ]);
  });
});
