import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ChatMessageRole, ChatMessageType } from "@langfuse/shared";
import {
  applyCodeMirrorSearchQuery,
  setActiveSearchMarkCodeMirrorRange,
} from "@/src/components/editor/CodeMirrorEditor";

import { createMessageSearchController } from "./controller";

vi.mock("@/src/components/editor/CodeMirrorEditor", () => ({
  applyCodeMirrorSearchQuery: vi.fn(),
  setActiveSearchMarkCodeMirrorRange: vi.fn(),
  unsetActiveSearchMarkCodeMirrorRange: vi.fn(),
}));

describe("message search controller", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.runOnlyPendingTimers();
    vi.useRealTimers();
  });

  const commitQuery = (
    controller: ReturnType<typeof createMessageSearchController>,
    query: string,
  ) => {
    controller.setQueryInput(query);
    vi.runAllTimers();
    return controller.getSnapshot().matches;
  };

  it("starts at the first match when Enter commits a pending query", () => {
    const controller = createMessageSearchController(["page-1"]);
    controller.registerPageMessages("page-1", [
      {
        id: "message-1",
        type: ChatMessageType.User,
        role: ChatMessageRole.User,
        content: "blue red blue blue",
      },
    ]);

    controller.setQueryInput("blue");
    controller.nextMatch();
    expect(controller.getSnapshot().activeMatch?.from).toBe(0);

    controller.nextMatch();
    expect(controller.getSnapshot().activeMatch?.from).toBe(9);
  });

  it("scrolls straight to the last match when Previous commits a pending query", () => {
    const controller = createMessageSearchController(["page-1"]);
    const ids = ["first", "second", "last"];
    const message = {
      type: ChatMessageType.User,
      role: ChatMessageRole.User,
      content: "blue",
    } as const;
    controller.registerPageMessages(
      "page-1",
      ids.map((id) => ({ id, ...message })),
    );
    const scrolled: string[] = [];
    for (const id of ids) {
      const row = document.createElement("div");
      row.scrollIntoView = () => {
        scrolled.push(id);
      };
      controller.registerMessageTarget("page-1", id, {
        rowRef: { current: row },
        editorRef: { current: null },
      });
    }

    controller.setQueryInput("blue");
    controller.previousMatch();

    expect(controller.getSnapshot().activeMatch?.messageId).toBe("last");
    expect(scrolled).toEqual(["last"]);
  });

  it("finds all occurrences of a query", () => {
    const controller = createMessageSearchController(["page-1"]);

    controller.registerPageMessages("page-1", [
      {
        id: "message-1",
        type: ChatMessageType.System,
        role: ChatMessageRole.System,
        content:
          "Lorem ipsum dolor sit amet, consectetur adipiscing elit, sed do eiusmod tempor incididunt ut labore et dolore magna aliqua. ",
      },
      {
        id: "message-2",
        type: ChatMessageType.User,
        role: ChatMessageRole.User,
        content:
          "Lorem ipsum dolor sit amet, consectetur adipiscing elit, sed do eiusmod tempor incididunt ut labore et dolore magna aliqua. ",
      },
    ]);

    expect(commitQuery(controller, "Lorem")).toEqual([
      expect.objectContaining({
        messageId: "message-1",
        from: 0,
        to: 5,
      }),
      expect.objectContaining({
        messageId: "message-2",
        from: 0,
        to: 5,
      }),
    ]);

    expect(commitQuery(controller, "dolor")).toEqual([
      expect.objectContaining({
        messageId: "message-1",
        from: 12,
        to: 17,
      }),
      expect.objectContaining({
        messageId: "message-1",
        from: 103,
        to: 108,
      }),
      expect.objectContaining({
        messageId: "message-2",
        from: 12,
        to: 17,
      }),
      expect.objectContaining({
        messageId: "message-2",
        from: 103,
        to: 108,
      }),
    ]);
  });

  // Regression test for https://github.com/langfuse/langfuse/issues/13002
  it("matches fullwidth and halfwidth variants consistently", () => {
    const controller = createMessageSearchController(["page-1"]);

    controller.registerPageMessages("page-1", [
      {
        id: "message-1",
        type: ChatMessageType.System,
        role: ChatMessageRole.System,
        content:
          "Langfuse is an LLM observability platform. Ｌａｎｇｆｕｓｅ is also great.",
      },
    ]);

    expect(commitQuery(controller, "Ｌａｎｇｆｕｓｅ")).toEqual([
      expect.objectContaining({ from: 0, to: 8 }),
      expect.objectContaining({ from: 43, to: 51 }),
    ]);
    expect(commitQuery(controller, "Langfuse")).toEqual([
      expect.objectContaining({ from: 0, to: 8 }),
      expect.objectContaining({ from: 43, to: 51 }),
    ]);
    expect(commitQuery(controller, "langfuse")).toEqual([
      expect.objectContaining({ from: 0, to: 8 }),
      expect.objectContaining({ from: 43, to: 51 }),
    ]);
  });

  // Regression test for https://github.com/langfuse/langfuse/issues/13002
  it("returns original document offsets for full compatibility character matches", () => {
    const controller = createMessageSearchController(["page-1"]);

    controller.registerPageMessages("page-1", [
      {
        id: "message-1",
        type: ChatMessageType.System,
        role: ChatMessageRole.System,
        content: "高さ180㌢の棚",
      },
    ]);

    expect(commitQuery(controller, "センチ")).toEqual([
      expect.objectContaining({ from: 5, to: 6 }),
    ]);
  });

  it("returns original document offsets for partial compatibility character matches", () => {
    const controller = createMessageSearchController(["page-1"]);

    controller.registerPageMessages("page-1", [
      {
        id: "message-1",
        type: ChatMessageType.System,
        role: ChatMessageRole.System,
        content: "高さ180㌢の棚",
      },
    ]);

    expect(commitQuery(controller, "セン")).toEqual([
      expect.objectContaining({ from: 5, to: 6 }),
    ]);
    expect(commitQuery(controller, "ンチ")).toEqual([
      expect.objectContaining({ from: 5, to: 6 }),
    ]);
  });

  it("matches normalized compatibility substrings across source character boundaries", () => {
    const controller = createMessageSearchController(["page-1"]);

    controller.registerPageMessages("page-1", [
      {
        id: "message-1",
        type: ChatMessageType.System,
        role: ChatMessageRole.System,
        content: "高さ180㌢㍍の棚",
      },
    ]);

    expect(commitQuery(controller, "チメ")).toEqual([
      expect.objectContaining({ from: 5, to: 7 }),
    ]);
  });

  it("preserves leading and trailing whitespace in literal queries", () => {
    const controller = createMessageSearchController(["page-1"]);

    controller.registerPageMessages("page-1", [
      {
        id: "message-1",
        type: ChatMessageType.System,
        role: ChatMessageRole.System,
        content: " foo foo ",
      },
    ]);

    expect(commitQuery(controller, " foo")).toEqual([
      expect.objectContaining({ from: 0, to: 4 }),
      expect.objectContaining({ from: 4, to: 8 }),
    ]);
    expect(controller.getSnapshot().query).toBe(" foo");

    controller.setQueryInput("foo ");
    controller.nextMatch();

    expect(controller.getSnapshot().query).toBe("foo ");
    expect(controller.getSnapshot().matches).toEqual([
      expect.objectContaining({ from: 1, to: 5 }),
      expect.objectContaining({ from: 5, to: 9 }),
    ]);
  });

  it("clears whitespace-only input on blur", () => {
    const controller = createMessageSearchController(["page-1"]);

    controller.registerPageMessages("page-1", [
      {
        id: "message-1",
        type: ChatMessageType.System,
        role: ChatMessageRole.System,
        content: "a   b",
      },
    ]);

    controller.setQueryInput("   ");
    vi.runAllTimers();

    expect(controller.getSnapshot().queryInput).toBe("   ");
    expect(controller.getSnapshot().query).toBe("   ");
    expect(controller.getSnapshot().matches).toEqual([
      expect.objectContaining({ from: 1, to: 4 }),
    ]);

    controller.blurQueryInput();

    expect(controller.getSnapshot().queryInput).toBe("");
    expect(controller.getSnapshot().query).toBe("");
    expect(controller.getSnapshot().matches).toEqual([]);
  });

  it("reapplies editor search decorations when message content changes during an active search", () => {
    const controller = createMessageSearchController(["page-1"]);
    const editorRef = { current: null };
    const initialMessages = [
      {
        id: "message-1",
        type: ChatMessageType.System,
        role: ChatMessageRole.System,
        content: "foo bar",
      },
    ] as const;

    controller.registerPageMessages("page-1", [...initialMessages]);
    controller.registerMessageTarget("page-1", "message-1", {
      rowRef: { current: null },
      editorRef,
    });

    expect(commitQuery(controller, "foo")).toHaveLength(1);
    const activeMatchBefore = controller.getSnapshot().activeMatch;

    vi.mocked(applyCodeMirrorSearchQuery).mockClear();
    vi.mocked(setActiveSearchMarkCodeMirrorRange).mockClear();

    controller.registerPageMessages("page-1", [
      {
        ...initialMessages[0],
        content: "foo foo bar",
      },
    ]);

    expect(controller.getSnapshot().matches).toHaveLength(2);
    expect(controller.getSnapshot().activeMatch?.key).toBe(
      activeMatchBefore?.key,
    );
    expect(applyCodeMirrorSearchQuery).toHaveBeenCalledTimes(1);
    expect(applyCodeMirrorSearchQuery).toHaveBeenCalledWith(editorRef, "foo", [
      { from: 0, to: 3 },
      { from: 4, to: 7 },
    ]);
    expect(setActiveSearchMarkCodeMirrorRange).toHaveBeenCalledTimes(1);
    expect(setActiveSearchMarkCodeMirrorRange).toHaveBeenCalledWith(
      editorRef,
      {
        from: 0,
        to: 3,
      },
      { scrollIntoView: false },
    );
  });

  it("does not scroll the active match during streaming updates", () => {
    const controller = createMessageSearchController(["page-1"]);
    const editorRef = { current: null };
    const pageScrollIntoView = vi.fn();
    const rowScrollIntoView = vi.fn();

    controller.registerPageTarget("page-1", {
      pageRef: {
        current: {
          scrollIntoView: pageScrollIntoView,
        } as unknown as HTMLDivElement,
      },
    });
    controller.registerPageMessages("page-1", [
      {
        id: "message-1",
        type: ChatMessageType.System,
        role: ChatMessageRole.System,
        content: "foo",
      },
    ]);
    controller.registerMessageTarget("page-1", "message-1", {
      rowRef: {
        current: {
          scrollIntoView: rowScrollIntoView,
        } as unknown as HTMLDivElement,
      },
      editorRef,
    });

    commitQuery(controller, "foo");

    expect(pageScrollIntoView).toHaveBeenCalledTimes(1);
    expect(rowScrollIntoView).toHaveBeenCalledTimes(1);
    expect(setActiveSearchMarkCodeMirrorRange).toHaveBeenLastCalledWith(
      editorRef,
      { from: 0, to: 3 },
      { scrollIntoView: true },
    );

    pageScrollIntoView.mockClear();
    rowScrollIntoView.mockClear();
    vi.mocked(applyCodeMirrorSearchQuery).mockClear();
    vi.mocked(setActiveSearchMarkCodeMirrorRange).mockClear();

    controller.registerPageMessages("page-1", [
      {
        id: "message-1",
        type: ChatMessageType.System,
        role: ChatMessageRole.System,
        content: "foo bar",
      },
    ]);
    controller.registerPageMessages("page-1", [
      {
        id: "message-1",
        type: ChatMessageType.System,
        role: ChatMessageRole.System,
        content: "foo bar baz",
      },
    ]);

    expect(controller.getSnapshot().activeMatch?.key).toBe(
      "page-1:message-1:0:3",
    );
    expect(pageScrollIntoView).not.toHaveBeenCalled();
    expect(rowScrollIntoView).not.toHaveBeenCalled();
    expect(applyCodeMirrorSearchQuery).toHaveBeenCalledTimes(2);
    expect(setActiveSearchMarkCodeMirrorRange).toHaveBeenCalledTimes(2);
    expect(setActiveSearchMarkCodeMirrorRange).toHaveBeenNthCalledWith(
      1,
      editorRef,
      { from: 0, to: 3 },
      { scrollIntoView: false },
    );
    expect(setActiveSearchMarkCodeMirrorRange).toHaveBeenNthCalledWith(
      2,
      editorRef,
      { from: 0, to: 3 },
      { scrollIntoView: false },
    );
  });
});
