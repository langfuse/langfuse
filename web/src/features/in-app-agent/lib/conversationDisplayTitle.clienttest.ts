// @vitest-environment node

import { getDefaultConversationTitle } from "@langfuse/shared/in-app-agent";

import {
  getConversationDisplayTitle,
  getFirstQuestion,
} from "./conversationDisplayTitle";

describe("getConversationDisplayTitle", () => {
  it("names a conversation by its first question until it has a title", () => {
    const untitled = {
      title: getDefaultConversationTitle(new Date(2026, 10, 19, 9, 5)),
      renamedByUserAt: null,
    };
    const firstQuestion = getFirstQuestion([
      { id: "1", role: "user", content: "Which traces\nfailed  yesterday?" },
      { id: "2", role: "assistant", content: "Three traces failed." },
      { id: "3", role: "user", content: "And today?" },
    ]);

    expect(getConversationDisplayTitle(untitled, firstQuestion)).toBe(
      "Which traces failed yesterday?",
    );
    expect(
      getConversationDisplayTitle(
        { title: "Investigate latency regressions", renamedByUserAt: null },
        firstQuestion,
      ),
    ).toBe("Investigate latency regressions");
    // A name the user chose stays, even one that reads like the default.
    expect(
      getConversationDisplayTitle(
        { ...untitled, renamedByUserAt: new Date() },
        firstQuestion,
      ),
    ).toBe(untitled.title);
    expect(getConversationDisplayTitle(untitled, null)).toBe(untitled.title);
    expect(getConversationDisplayTitle(untitled, "a".repeat(100))).toBe(
      `${"a".repeat(79)}…`,
    );
  });
});
