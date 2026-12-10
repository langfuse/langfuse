// @vitest-environment node

import { getDefaultConversationTitle } from "@langfuse/shared/in-app-agent";

import {
  getConversationDisplayTitle,
  getFirstQuestion,
} from "./conversationDisplayTitle";

describe("getConversationDisplayTitle", () => {
  it("names a conversation by its first question until it has a title", () => {
    const defaultTitle = getDefaultConversationTitle(
      new Date(2026, 10, 19, 9, 5),
    );
    const firstQuestion = getFirstQuestion([
      { id: "1", role: "user", content: "Which traces\nfailed  yesterday?" },
      { id: "2", role: "assistant", content: "Three traces failed." },
      { id: "3", role: "user", content: "And today?" },
    ]);

    expect(getConversationDisplayTitle(defaultTitle, firstQuestion)).toBe(
      "Which traces failed yesterday?",
    );
    expect(
      getConversationDisplayTitle(
        "Investigate latency regressions",
        firstQuestion,
      ),
    ).toBe("Investigate latency regressions");
    expect(getConversationDisplayTitle(defaultTitle, null)).toBe(defaultTitle);
    expect(getConversationDisplayTitle(defaultTitle, "a".repeat(100))).toBe(
      `${"a".repeat(79)}…`,
    );
  });
});
