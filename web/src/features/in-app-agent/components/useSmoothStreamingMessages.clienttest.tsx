import { act, fireEvent, render, screen } from "@testing-library/react";
import { StrictMode } from "react";

import type { InAppAgentPendingToolApproval } from "./InAppAiAgentProvider";
import type { AgUiMessage } from "@langfuse/shared/in-app-agent";
import { useSmoothStreamingMessages } from "./useSmoothStreamingMessages";

const userMessage = {
  id: "user",
  role: "user",
  content: "Investigate this",
} satisfies AgUiMessage;

const assistantMessage = (content: string) =>
  ({
    id: "assistant",
    role: "assistant",
    content,
  }) satisfies AgUiMessage;

const reasoningMessage = (content: string) =>
  ({
    id: "reasoning",
    role: "reasoning",
    content,
  }) satisfies AgUiMessage;

const assistantToolMessage = (toolCallIds: string[], isLoading: boolean) =>
  ({
    id: "assistant-tools",
    role: "assistant",
    content: "",
    isLoading,
    toolCalls: toolCallIds.map((toolCallId) => ({
      id: toolCallId,
      type: "function" as const,
      function: {
        name: `tool-${toolCallId}`,
        arguments: "{}",
      },
    })),
  }) satisfies AgUiMessage & { isLoading: boolean };

const toolResultMessage = (toolCallId: string) =>
  ({
    id: `result-${toolCallId}`,
    role: "tool",
    toolCallId,
    content: "done",
  }) satisfies AgUiMessage;

const pendingToolApproval = (
  id: string,
  status: InAppAgentPendingToolApproval["status"],
) =>
  ({
    id,
    status,
    approvalRequest: {
      type: "tool_approval_request",
      toolCallId: id,
      toolName: `tool-${id}`,
      args: {},
      runId: "run-1",
    },
  }) satisfies InAppAgentPendingToolApproval;

let prefersReducedMotion = false;
const noPendingToolApprovals: InAppAgentPendingToolApproval[] = [];

function runAllAnimationFrames() {
  while (vi.getTimerCount() > 0) {
    act(() => {
      vi.advanceTimersByTime(40);
    });
  }
}

function advanceAnimationFrames(frameCount: number) {
  for (let frame = 0; frame < frameCount; frame += 1) {
    act(() => {
      vi.advanceTimersByTime(40);
    });
  }
}

function TestConsumer({
  liveMessageVersion,
  messages,
  pendingToolApprovals = noPendingToolApprovals,
}: {
  liveMessageVersion: number;
  messages: AgUiMessage[];
  pendingToolApprovals?: InAppAgentPendingToolApproval[];
}) {
  const smoothStreaming = useSmoothStreamingMessages({
    messages,
    liveMessageVersion,
    pendingToolApprovals,
    shouldFlush: false,
  });
  const latestMessage = smoothStreaming.messages.at(-1);
  const isLoading =
    latestMessage &&
    "isLoading" in latestMessage &&
    latestMessage.isLoading === true;
  const toolCallIds = smoothStreaming.messages.flatMap((message) =>
    message.role === "assistant"
      ? (message.toolCalls?.map((toolCall) => toolCall.id) ?? [])
      : [],
  );
  const toolResultIds = smoothStreaming.messages.flatMap((message) =>
    message.role === "tool" ? [message.toolCallId] : [],
  );

  return (
    <>
      <span data-testid="content">
        {typeof latestMessage?.content === "string"
          ? latestMessage.content
          : ""}
      </span>
      <span data-testid="animating">
        {smoothStreaming.isAnimating ? "true" : "false"}
      </span>
      <span data-testid="loading">{isLoading ? "true" : "false"}</span>
      <span data-testid="message-ids">
        {smoothStreaming.messages.map((message) => message.id).join(",")}
      </span>
      {smoothStreaming.messages.map((message) =>
        typeof message.content === "string" ? (
          <span key={message.id} data-testid={`content-${message.id}`}>
            {message.content}
          </span>
        ) : null,
      )}
      <span data-testid="approval-ids">
        {smoothStreaming.pendingToolApprovals
          .map((approval) => approval.id)
          .join(",")}
      </span>
      <span data-testid="approval-statuses">
        {smoothStreaming.pendingToolApprovals
          .map((approval) => approval.status)
          .join(",")}
      </span>
      <span data-testid="running-tool-call-ids">
        {smoothStreaming.runningToolCallIds.join(",")}
      </span>
      <span data-testid="tool-call-ids">{toolCallIds.join(",")}</span>
      <span data-testid="tool-result-ids">{toolResultIds.join(",")}</span>
      <button type="button" onClick={smoothStreaming.finishAnimation}>
        Stop display
      </button>
    </>
  );
}

describe("useSmoothStreamingMessages", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    prefersReducedMotion = false;
    vi.stubGlobal(
      "matchMedia",
      vi.fn(() => ({ matches: prefersReducedMotion })),
    );
  });

  afterEach(() => {
    act(() => {
      vi.runOnlyPendingTimers();
    });
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("keeps display pacing and loading state local to the transcript", () => {
    const content =
      "This coarse canonical update should be revealed smoothly by the transcript only.";
    const assistantMessage = (isLoading: boolean) =>
      ({
        id: "assistant",
        role: "assistant",
        content,
        isLoading,
      }) satisfies AgUiMessage & { isLoading: boolean };
    const { rerender } = render(
      <StrictMode>
        <TestConsumer liveMessageVersion={0} messages={[userMessage]} />
      </StrictMode>,
    );

    rerender(
      <StrictMode>
        <TestConsumer
          liveMessageVersion={1}
          messages={[userMessage, assistantMessage(true)]}
        />
      </StrictMode>,
    );

    expect(screen.getByTestId("content")).not.toHaveTextContent(content);
    expect(screen.getByTestId("animating")).toHaveTextContent("true");

    rerender(
      <StrictMode>
        <TestConsumer
          liveMessageVersion={1}
          messages={[userMessage, assistantMessage(false)]}
        />
      </StrictMode>,
    );

    expect(screen.getByTestId("loading")).toHaveTextContent("true");

    act(() => {
      vi.advanceTimersByTime(300);
    });

    expect(screen.getByTestId("content")).not.toHaveTextContent(content);
    expect(screen.getByTestId("animating")).toHaveTextContent("true");

    runAllAnimationFrames();

    expect(screen.getByTestId("content")).toHaveTextContent(content);
    expect(screen.getByTestId("animating")).toHaveTextContent("false");
    expect(screen.getByTestId("loading")).toHaveTextContent("false");
  });

  it("does not animate hydrated history", () => {
    const content =
      "This historical assistant response is long but should appear immediately.";
    const { rerender } = render(
      <TestConsumer liveMessageVersion={0} messages={[]} />,
    );

    rerender(
      <TestConsumer
        liveMessageVersion={0}
        messages={[
          {
            id: "assistant",
            role: "assistant",
            content,
          },
        ]}
      />,
    );

    expect(screen.getByTestId("content")).toHaveTextContent(content);
    expect(screen.getByTestId("animating")).toHaveTextContent("false");
  });

  it("shows cached history immediately when switching conversations", () => {
    const firstConversationText = "a".repeat(80);
    const cachedConversationText = "b".repeat(80);
    const { rerender } = render(
      <TestConsumer liveMessageVersion={0} messages={[userMessage]} />,
    );

    rerender(
      <TestConsumer
        liveMessageVersion={1}
        messages={[userMessage, assistantMessage(firstConversationText)]}
      />,
    );
    runAllAnimationFrames();

    rerender(
      <TestConsumer
        liveMessageVersion={0}
        messages={[
          { id: "cached-user", role: "user", content: "Cached conversation" },
          {
            id: "cached-assistant",
            role: "assistant",
            content: cachedConversationText,
          },
        ]}
      />,
    );

    expect(screen.getByTestId("content")).toHaveTextContent(
      cachedConversationText,
    );
    expect(screen.getByTestId("animating")).toHaveTextContent("false");
  });

  it("animates a live message that completes in one update", () => {
    const content =
      "This final response arrived atomically but should still be displayed smoothly.";
    const { rerender } = render(
      <TestConsumer liveMessageVersion={0} messages={[userMessage]} />,
    );

    rerender(
      <TestConsumer
        liveMessageVersion={1}
        messages={[
          userMessage,
          {
            id: "assistant",
            role: "assistant",
            content,
          },
        ]}
      />,
    );

    expect(screen.getByTestId("content")).not.toHaveTextContent(content);
    expect(screen.getByTestId("animating")).toHaveTextContent("true");

    runAllAnimationFrames();

    expect(screen.getByTestId("content")).toHaveTextContent(content);
    expect(screen.getByTestId("animating")).toHaveTextContent("false");
  });

  it("finishes the local reveal immediately when the user stops a completed server run", () => {
    const content =
      "The server has already completed this response while the drawer is still revealing it.";
    const { rerender } = render(
      <TestConsumer liveMessageVersion={0} messages={[userMessage]} />,
    );

    rerender(
      <TestConsumer
        liveMessageVersion={1}
        messages={[userMessage, assistantMessage(content)]}
      />,
    );

    expect(screen.getByTestId("content")).not.toHaveTextContent(content);
    expect(screen.getByTestId("animating")).toHaveTextContent("true");

    fireEvent.click(screen.getByRole("button", { name: "Stop display" }));

    expect(screen.getByTestId("content")).toHaveTextContent(content);
    expect(screen.getByTestId("animating")).toHaveTextContent("false");
  });

  /**
   * Replaces three earlier cases that pinned the EMA-only ceiling (observed
   * rate, late-chunk headroom, single-fast-chunk clamp). Those bounds were
   * derived from a *generation* rate, which is meaningless once text arrives in
   * whole compacted blocks: the backlog-aware floor dominates there, so
   * re-asserting the old ceilings would only restate the implementation.
   *
   * What is worth protecting is the user-visible regression the floor fixes. A
   * ~800-grapheme block at the 40 graphemes/second default crawled for ~20s,
   * which is what the background path publishes on every flush. The floor
   * recomputes from the remaining backlog each frame, so it eases out rather
   * than finishing on a hard deadline — hence a generous bound here. It is
   * still an order of magnitude away from the old behavior, which is the point.
   */
  it("reveals a whole compacted block progressively, not at the default crawl", () => {
    const { rerender } = render(
      <TestConsumer liveMessageVersion={0} messages={[userMessage]} />,
    );

    rerender(
      <TestConsumer
        liveMessageVersion={1}
        messages={[userMessage, assistantMessage("")]}
      />,
    );
    act(() => {
      vi.advanceTimersByTime(2_000);
    });

    const generatedContent = "x".repeat(800);
    rerender(
      <TestConsumer
        liveMessageVersion={2}
        messages={[userMessage, assistantMessage(generatedContent)]}
      />,
    );

    advanceAnimationFrames(1);
    const afterFirstFrame =
      screen.getByTestId("content-assistant").textContent?.length ?? 0;
    // Smoothed, not dumped.
    expect(afterFirstFrame).toBeGreaterThan(0);
    expect(afterFirstFrame).toBeLessThan(generatedContent.length);

    let frames = 1;
    const maxFrames = Math.ceil(5_000 / 40);
    while (
      frames < maxFrames &&
      (screen.getByTestId("content-assistant").textContent?.length ?? 0) <
        generatedContent.length
    ) {
      advanceAnimationFrames(1);
      frames += 1;
    }

    expect(screen.getByTestId("content-assistant")).toHaveTextContent(
      generatedContent,
    );
    // 800 graphemes at the 40/s default would have needed ~500 frames (~20s).
    expect(frames).toBeLessThan(maxFrames);
    runAllAnimationFrames();
  });

  it("reveals a markdown link in one frame instead of pacing its URL", () => {
    const { rerender } = render(
      <TestConsumer liveMessageVersion={0} messages={[userMessage]} />,
    );
    const answer = "The newest dashboard is Cost per interaction.";
    const link =
      "[Open dashboard](/project/project-1/dashboards/cmxdu94u3000d1g7z1qss1s6p)";

    rerender(
      <TestConsumer
        liveMessageVersion={1}
        messages={[userMessage, assistantMessage(`${answer}\n\n${link}`)]}
      />,
    );

    let frames = 0;
    while (
      !screen.getByTestId("content-assistant").textContent?.includes("[Open")
    ) {
      advanceAnimationFrames(1);
      frames += 1;
    }
    // The frame that reaches the link reveals all of it.
    expect(screen.getByTestId("content-assistant").textContent).toBe(
      `${answer}\n\n${link}`,
    );
    expect(frames).toBeLessThan(Math.ceil(1_500 / 40));
    runAllAnimationFrames();
  });

  it("reveals reasoning and assistant text before later tools", () => {
    const reasoningContent = "r".repeat(40);
    const assistantContent = "a".repeat(40);
    const toolMessage = {
      id: "tool-result",
      role: "tool",
      toolCallId: "tool-call",
      content: "done",
    } satisfies AgUiMessage;
    const { rerender } = render(
      <TestConsumer liveMessageVersion={0} messages={[userMessage]} />,
    );

    rerender(
      <TestConsumer
        liveMessageVersion={1}
        messages={[
          userMessage,
          reasoningMessage(reasoningContent),
          {
            id: "assistant-2",
            role: "assistant",
            content: assistantContent,
          },
          toolMessage,
        ]}
      />,
    );
    advanceAnimationFrames(30);

    expect(screen.getByTestId("content-reasoning")).toHaveTextContent(
      reasoningContent,
    );
    expect(screen.getByTestId("content-assistant-2")).not.toHaveTextContent(
      assistantContent,
    );
    expect(screen.getByTestId("message-ids")).not.toHaveTextContent(
      "tool-result",
    );
  });

  it("smooths reasoning without splitting graphemes", () => {
    const content =
      "Checking 👨‍👩‍👧‍👦 cafe\u0301 latency across the selected traces.";
    const { rerender } = render(
      <TestConsumer liveMessageVersion={0} messages={[userMessage]} />,
    );

    rerender(
      <TestConsumer
        liveMessageVersion={1}
        messages={[userMessage, reasoningMessage(content)]}
      />,
    );

    const renderedContent = [screen.getByTestId("content").textContent];
    while (vi.getTimerCount() > 0) {
      act(() => {
        vi.advanceTimersByTime(40);
      });
      renderedContent.push(screen.getByTestId("content").textContent);
    }

    expect(renderedContent).not.toContain("Checking 👨");
    expect(renderedContent).not.toContain("Checking 👨‍");
    expect(screen.getByTestId("content")).toHaveTextContent(content);
  });

  it("detects content when the agent mutates a message in place", () => {
    const reasoning = reasoningMessage("");
    const messages = [userMessage, reasoning];
    const { rerender } = render(
      <TestConsumer liveMessageVersion={0} messages={messages} />,
    );

    reasoning.content =
      "The agent mutated this reasoning object with a large chunk instead of replacing it.";
    rerender(<TestConsumer liveMessageVersion={1} messages={messages} />);

    expect(screen.getByTestId("content")).not.toHaveTextContent(
      reasoning.content,
    );

    runAllAnimationFrames();
    expect(screen.getByTestId("content")).toHaveTextContent(reasoning.content);
  });

  it("applies small chunks immediately", () => {
    const { rerender } = render(
      <TestConsumer liveMessageVersion={0} messages={[userMessage]} />,
    );

    rerender(
      <TestConsumer
        liveMessageVersion={1}
        messages={[userMessage, assistantMessage("Short")]}
      />,
    );

    expect(screen.getByTestId("content")).toHaveTextContent("Short");
    expect(screen.getByTestId("animating")).toHaveTextContent("false");
    expect(vi.getTimerCount()).toBe(0);
  });

  it("holds structural messages behind buffered text", () => {
    const content =
      "First reveal this complete explanation before showing the tool result that follows it.";
    const toolMessage = {
      id: "tool-result",
      role: "tool",
      toolCallId: "tool-call",
      content: "done",
    } satisfies AgUiMessage;
    const { rerender } = render(
      <TestConsumer liveMessageVersion={0} messages={[userMessage]} />,
    );

    rerender(
      <TestConsumer
        liveMessageVersion={1}
        messages={[userMessage, assistantMessage(content)]}
      />,
    );
    rerender(
      <TestConsumer
        liveMessageVersion={1}
        messages={[userMessage, assistantMessage(content), toolMessage]}
      />,
    );

    expect(screen.getByTestId("message-ids")).not.toHaveTextContent(
      "tool-result",
    );

    runAllAnimationFrames();
    expect(screen.getByTestId("message-ids")).toHaveTextContent(
      "user,assistant,tool-result",
    );
  });

  it("reveals at most two tools per second", () => {
    const { rerender } = render(
      <TestConsumer liveMessageVersion={0} messages={[userMessage]} />,
    );

    rerender(
      <TestConsumer
        liveMessageVersion={1}
        messages={[
          userMessage,
          assistantToolMessage(["tool-1", "tool-2", "tool-3"], true),
        ]}
      />,
    );

    expect(screen.getByTestId("tool-call-ids")).toHaveTextContent("tool-1");
    expect(screen.getByTestId("tool-call-ids")).not.toHaveTextContent("tool-2");

    act(() => {
      vi.advanceTimersByTime(499);
    });
    expect(screen.getByTestId("tool-call-ids")).not.toHaveTextContent("tool-2");

    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(screen.getByTestId("tool-call-ids")).toHaveTextContent(
      "tool-1,tool-2",
    );

    act(() => {
      vi.advanceTimersByTime(500);
    });
    expect(screen.getByTestId("tool-call-ids")).toHaveTextContent(
      "tool-1,tool-2,tool-3",
    );
  });

  it("finishes revealing tools when a timer fires before its due time", () => {
    const readClock = performance.now.bind(performance);
    let clockOffsetMs = 0.5;
    const clock = vi
      .spyOn(performance, "now")
      .mockImplementation(() => readClock() + clockOffsetMs);
    const { rerender } = render(
      <TestConsumer liveMessageVersion={0} messages={[userMessage]} />,
    );
    rerender(
      <TestConsumer
        liveMessageVersion={1}
        messages={[
          userMessage,
          assistantToolMessage(["tool-1", "tool-2"], false),
          toolResultMessage("tool-1"),
          toolResultMessage("tool-2"),
        ]}
      />,
    );
    expect(screen.getByTestId("tool-call-ids")).not.toHaveTextContent("tool-2");

    // The pending timer now fires 0.5 ms before the reveal it was set for.
    clockOffsetMs = 0;
    advanceAnimationFrames(100);
    clock.mockRestore();

    expect(screen.getByTestId("tool-result-ids")).toHaveTextContent(
      "tool-1,tool-2",
    );
    expect(screen.getByTestId("animating")).toHaveTextContent("false");
  });

  it("preserves tool pacing across loading-only updates", () => {
    const { rerender } = render(
      <TestConsumer liveMessageVersion={0} messages={[userMessage]} />,
    );
    rerender(
      <TestConsumer
        liveMessageVersion={1}
        messages={[
          userMessage,
          assistantToolMessage(["tool-1", "tool-2"], true),
        ]}
      />,
    );

    act(() => {
      vi.advanceTimersByTime(100);
    });
    rerender(
      <TestConsumer
        liveMessageVersion={1}
        messages={[
          userMessage,
          assistantToolMessage(["tool-1", "tool-2"], false),
        ]}
      />,
    );

    expect(screen.getByTestId("tool-call-ids")).toHaveTextContent("tool-1");
    expect(screen.getByTestId("tool-call-ids")).not.toHaveTextContent("tool-2");
    expect(screen.getByTestId("running-tool-call-ids")).toHaveTextContent(
      "tool-1",
    );

    act(() => {
      vi.advanceTimersByTime(649);
    });
    expect(screen.getByTestId("running-tool-call-ids")).toHaveTextContent(
      "tool-1",
    );
  });

  it("keeps a completed tool running for at least 750 ms", () => {
    const { rerender } = render(
      <TestConsumer liveMessageVersion={0} messages={[userMessage]} />,
    );
    rerender(
      <TestConsumer
        liveMessageVersion={1}
        messages={[userMessage, assistantToolMessage(["tool-1"], true)]}
      />,
    );

    act(() => {
      vi.advanceTimersByTime(100);
    });
    rerender(
      <TestConsumer
        liveMessageVersion={2}
        messages={[
          userMessage,
          assistantToolMessage(["tool-1"], false),
          toolResultMessage("tool-1"),
        ]}
      />,
    );

    expect(screen.getByTestId("tool-result-ids")).toBeEmptyDOMElement();
    expect(screen.getByTestId("animating")).toHaveTextContent("true");

    act(() => {
      vi.advanceTimersByTime(649);
    });
    expect(screen.getByTestId("tool-result-ids")).toBeEmptyDOMElement();

    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(screen.getByTestId("tool-result-ids")).toHaveTextContent("tool-1");
  });

  it("paces approval appearance but applies submitting immediately", () => {
    const { rerender } = render(
      <TestConsumer liveMessageVersion={0} messages={[userMessage]} />,
    );
    const firstApproval = pendingToolApproval("approval-1", "pending");
    const secondApproval = pendingToolApproval("approval-2", "pending");

    rerender(
      <TestConsumer
        liveMessageVersion={1}
        messages={[userMessage]}
        pendingToolApprovals={[firstApproval, secondApproval]}
      />,
    );

    expect(screen.getByTestId("approval-ids")).toHaveTextContent("approval-1");
    expect(screen.getByTestId("approval-ids")).not.toHaveTextContent(
      "approval-2",
    );

    rerender(
      <TestConsumer
        liveMessageVersion={1}
        messages={[userMessage]}
        pendingToolApprovals={[
          pendingToolApproval("approval-1", "submitting"),
          secondApproval,
        ]}
      />,
    );
    expect(screen.getByTestId("approval-statuses")).toHaveTextContent(
      "submitting",
    );

    act(() => {
      vi.advanceTimersByTime(500);
    });
    expect(screen.getByTestId("approval-ids")).toHaveTextContent(
      "approval-1,approval-2",
    );
  });

  it("shows an approval restored from history without pacing the restored tools", () => {
    // A pending approval survives a refresh, so hydration delivers it with no
    // live publication. Pacing that schedules an appearance transition for every
    // tool call in the restored history at 2/second, and the approval card sorts
    // last — so it waited behind the whole backlog while `isAnimating` kept the
    // drawer looking like the run was still executing.
    const { rerender } = render(
      <TestConsumer liveMessageVersion={0} messages={[userMessage]} />,
    );

    rerender(
      <TestConsumer
        liveMessageVersion={0}
        messages={[
          userMessage,
          assistantToolMessage(["tool-1", "tool-2", "tool-3"], true),
        ]}
        pendingToolApprovals={[pendingToolApproval("approval-1", "pending")]}
      />,
    );

    // Hydration is applied whole: the restored tools and the approval are all
    // visible on the first render, with nothing left animating.
    expect(screen.getByTestId("tool-call-ids")).toHaveTextContent(
      "tool-1,tool-2,tool-3",
    );
    expect(screen.getByTestId("approval-ids")).toHaveTextContent("approval-1");
    expect(screen.getByTestId("animating")).toHaveTextContent("false");
  });

  it("does not animate for reduced-motion users", () => {
    prefersReducedMotion = true;
    const content =
      "This large chunk should be applied at once when reduced motion is enabled.";
    const { rerender } = render(
      <TestConsumer liveMessageVersion={0} messages={[userMessage]} />,
    );

    rerender(
      <TestConsumer
        liveMessageVersion={1}
        messages={[userMessage, assistantMessage(content)]}
      />,
    );

    expect(screen.getByTestId("content")).toHaveTextContent(content);
    expect(screen.getByTestId("animating")).toHaveTextContent("false");
    expect(vi.getTimerCount()).toBe(0);
  });

  it("flushes active animation when animation becomes disabled", () => {
    const content =
      "This active animation should finish when reduced motion becomes enabled.";
    const { rerender } = render(
      <TestConsumer liveMessageVersion={0} messages={[userMessage]} />,
    );

    rerender(
      <TestConsumer
        liveMessageVersion={1}
        messages={[userMessage, assistantMessage(content)]}
      />,
    );
    prefersReducedMotion = true;
    act(() => {
      document.dispatchEvent(new Event("visibilitychange"));
    });

    expect(screen.getByTestId("content")).toHaveTextContent(content);
    expect(screen.getByTestId("animating")).toHaveTextContent("false");
    expect(vi.getTimerCount()).toBe(0);
  });

  it("cancels animation when the transcript unmounts", () => {
    const content =
      "This buffered response must not update the transcript after it unmounts.";
    const { rerender, unmount } = render(
      <TestConsumer liveMessageVersion={0} messages={[userMessage]} />,
    );

    rerender(
      <TestConsumer
        liveMessageVersion={1}
        messages={[userMessage, assistantMessage(content)]}
      />,
    );
    expect(vi.getTimerCount()).toBeGreaterThan(0);

    unmount();

    expect(vi.getTimerCount()).toBe(0);
  });
});
