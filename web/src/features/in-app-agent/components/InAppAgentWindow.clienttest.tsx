/* eslint-disable @repo/prefer-stories-over-client-tests */
import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { ScanSearch } from "@langfuse/icons";
import { InAppAgentRunStatus } from "@langfuse/shared/in-app-agent";
import { ClipboardProvider } from "@/src/context/ClipboardContext/ClipboardProvider";
import { LayerProvider } from "@/src/context/LayerContext/LayerContext";
import {
  InAppAgentWindow,
  type InAppAgentWindowProps,
} from "./InAppAgentWindow";
import { getInAppAgentAskPageContext } from "../fns/getInAppAgentAskPageContext";
import { ControlledInAppAgentWindow } from "./ControlledInAppAgentWindow";
import type { InAppAgentError } from "./utils/utils";

const capture = vi.fn();
const controlledAgent = vi.hoisted(() => ({
  value: {
    composerDraft: null as { id: number; text: string } | null,
    conversations: [] as Array<{ id: string; title: string | null }>,
    activityByConversationId: new Map<string, { state: string }>(),
    attentionCount: 0,
    error: null as InAppAgentError | null,
    hasMoreConversations: false,
    isLoadingMoreConversations: false,
    isRunning: true,
    isSelectedConversationHydrating: false,
    isSelectedConversationPersisted: false,
    isSubmitting: false,
    execution: {
      run: null as {
        id: string;
        status: InAppAgentRunStatus;
        errorCode: string | null;
        cancelRequested: boolean;
      } | null,
      isCancelling: false,
      cancel: vi.fn(),
    },
    invalidateConversations: vi.fn(),
    liveMessageVersion: 0,
    loadMoreConversations: vi.fn(),
    messages: [],
    pendingToolApprovals: [] as Array<{ id: string; status?: "pending" }>,
    approveToolCall: vi.fn(),
    rejectToolCall: vi.fn(),
    selectedConversationId: undefined as string | undefined,
    selectedConversationTitle: null,
    selectConversation: vi.fn(),
    submit: vi.fn(),
    queuedMessages: [],
    queueMessage: vi.fn(),
    removeQueuedMessage: vi.fn(),
    submitFeedback: vi.fn(),
  },
}));
const sessionEnvironment = vi.hoisted(() => ({
  enableExperimentalFeatures: false,
}));
const telemetryProjectQuery = vi.hoisted(() => ({
  value: {
    data: { projectId: "ai-features-project" } as
      | { projectId: string | null }
      | undefined,
    isPending: false,
    isError: false,
  },
}));

vi.mock("next-auth/react", () => ({
  useSession: () => ({
    data: {
      user: { featureFlags: {}, organizations: [] },
      environment: { ...sessionEnvironment },
    },
  }),
}));

vi.mock("@/src/utils/api", () => ({
  api: {
    inAppAgent: {
      telemetryProject: {
        useQuery: () => telemetryProjectQuery.value,
      },
    },
  },
}));

vi.mock("@/src/features/posthog-analytics/usePostHogClientCapture", () => ({
  usePostHogClientCapture: () => capture,
}));

vi.mock("next/router", () => ({
  useRouter: () => ({ asPath: "/", query: { projectId: "project-1" } }),
}));

vi.mock("./InAppAiAgentProvider", () => ({
  useInAppAiAgent: () => controlledAgent.value,
}));

const finishAnimation = vi.fn();

vi.mock("./useSmoothStreamingMessages", () => ({
  useSmoothStreamingMessages: () => ({
    finishAnimation,
    isAnimating: false,
    messages: [],
    pendingToolApprovals: [],
    runningToolCallIds: [],
  }),
}));

// jsdom does not implement Element scrolling.
Element.prototype.scrollTo = vi.fn();

function windowElement(
  overrides: Partial<
    Omit<InAppAgentWindowProps, "showCloseButton" | "onClose">
  > = {},
) {
  const props: InAppAgentWindowProps = {
    conversations: [],
    activityByConversationId: new Map(),
    error: null,
    executionUi: { notice: null, stop: null },
    hasMoreConversations: false,
    isAssistantTurnInProgress: false,
    isExpanded: false,
    isConversationInteractionDisabled: false,
    isSelectedConversationHydrating: false,
    isLoadingMoreConversations: false,
    messages: [],
    onApproveToolCall: vi.fn(),
    onDeleteConversation: vi.fn(),
    onExpandedChange: vi.fn(),
    onLoadMoreConversations: vi.fn(),
    onNewConversation: vi.fn(),
    onOpenConversationHistory: vi.fn(),
    onRejectToolCall: vi.fn(),
    onAnswerQuestionnaire: vi.fn(),
    onSelectConversation: vi.fn(),
    onSubmit: vi.fn().mockResolvedValue(true),
    onSubmitFeedback: vi.fn(),
    quickActionContext: "observability",
    quickActionResetKey: "/project/project-1/traces",
    pageContext: getInAppAgentAskPageContext("trace-list"),
    selectedConversationId: undefined,
    selectedConversationTitle: null,
    ...overrides,
    showCloseButton: false,
  };

  return (
    <ClipboardProvider>
      <LayerProvider>
        <InAppAgentWindow {...props} />
      </LayerProvider>
    </ClipboardProvider>
  );
}

function selectTab(name: string) {
  fireEvent.mouseDown(screen.getByRole("tab", { name }), {
    button: 0,
    ctrlKey: false,
  });
}

describe("InAppAgentWindow quick actions", () => {
  it("switches tabs, resets on route change, and submits the action prompt with analytics", async () => {
    const onSubmit = vi.fn().mockResolvedValue(true);
    const { rerender } = render(windowElement({ onSubmit }));

    expect(screen.queryByRole("status")).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /^stop/i }),
    ).not.toBeInTheDocument();
    expect(screen.getAllByRole("tab").map((tab) => tab.textContent)).toEqual([
      "Observe",
      "Prompts",
      "Evals",
      "Dashboards",
    ]);
    expect(screen.getByRole("tab", { name: "Observe" })).toHaveAttribute(
      "aria-selected",
      "true",
    );

    selectTab("Prompts");
    expect(screen.getByRole("tab", { name: "Prompts" })).toHaveAttribute(
      "aria-selected",
      "true",
    );

    rerender(
      windowElement({
        onSubmit,
        quickActionResetKey: "/project/project-1/observations",
      }),
    );
    expect(screen.getByRole("tab", { name: "Observe" })).toHaveAttribute(
      "aria-selected",
      "true",
    );

    selectTab("Prompts");
    fireEvent.click(screen.getByRole("button", { name: /^Create a prompt/ }));

    await waitFor(() => {
      expect(onSubmit).toHaveBeenCalledWith(
        "Help me create a new prompt in Langfuse prompt management, including choosing between a text and chat prompt, defining its variables, and setting a label.",
        undefined,
      );
    });
    expect(capture).toHaveBeenCalledWith("in_app_agent:quick_action_started", {
      quickActionKey: "create-prompt",
      quickActionCategory: "prompts",
      position: 0,
    });
    expect(capture).toHaveBeenCalledTimes(1);
  });

  it("shows focused actions on the initial tab and coarse actions elsewhere", () => {
    render(
      windowElement({
        focusedQuickActions: [
          {
            id: "analyze-this-trace",
            label: "Analyze this trace",
            description: "Run structured error analysis on this trace",
            icon: ScanSearch,
            prompt: "Analyze this trace.",
          },
        ],
        quickActionResetKey: "/project/project-1/traces/trace-1",
        pageContext: getInAppAgentAskPageContext("trace"),
      }),
    );

    expect(
      screen.getByRole("button", { name: /^Analyze this trace/ }),
    ).toBeInTheDocument();

    selectTab("Prompts");
    expect(
      screen.getByRole("button", { name: /^Create a prompt/ }),
    ).toBeInTheDocument();
  });

  it("previews a starter's prompt in the empty field while the pointer is on it", () => {
    render(
      windowElement({
        focusedQuickActions: [
          {
            id: "analyze-this-trace",
            label: "Analyze this trace",
            description: "Run structured error analysis on this trace",
            icon: ScanSearch,
            prompt: "Analyze this trace.",
          },
        ],
      }),
    );
    const starter = screen.getByRole("button", { name: /^Analyze this trace/ });

    fireEvent.mouseEnter(starter);
    expect(screen.getByText("Analyze this trace.")).toBeInTheDocument();

    // Enter on the empty field sends nothing, so the preview stays.
    const form = screen
      .getByRole("textbox", { name: "Message Halo" })
      .closest("form");
    if (!form) {
      throw new Error("Expected the assistant composer to render a form");
    }
    fireEvent.submit(form);
    expect(screen.getByText("Analyze this trace.")).toBeInTheDocument();

    fireEvent.mouseLeave(starter);
    expect(screen.queryByText("Analyze this trace.")).not.toBeInTheDocument();
  });

  it("keeps a focused starter's preview when the pointer passes over it", () => {
    render(
      windowElement({
        focusedQuickActions: [
          {
            id: "analyze-this-trace",
            label: "Analyze this trace",
            description: "Run structured error analysis on this trace",
            icon: ScanSearch,
            prompt: "Analyze this trace.",
          },
        ],
      }),
    );
    const starter = screen.getByRole("button", { name: /^Analyze this trace/ });

    fireEvent.focus(starter);
    fireEvent.mouseEnter(starter);
    fireEvent.mouseLeave(starter);
    expect(screen.getByText("Analyze this trace.")).toBeInTheDocument();

    fireEvent.blur(starter);
    expect(screen.queryByText("Analyze this trace.")).not.toBeInTheDocument();
  });
});

describe("InAppAgentWindow conversation history", () => {
  it("counts conversations that still owe the user a look on the history trigger", () => {
    render(
      windowElement({
        activityByConversationId: new Map([
          [
            "conversation-1",
            {
              activityKey: "run-1:SUCCEEDED",
              runId: "run-1",
              title: "Latency outliers",
              state: "done-unread",
              needsAttention: true,
            },
          ],
          [
            "conversation-2",
            {
              activityKey: "run-2:RUNNING",
              runId: "run-2",
              title: "Score correlation",
              state: "running",
              needsAttention: false,
            },
          ],
        ]),
      }),
    );

    expect(
      screen.getByRole("button", {
        name: "Conversation history (1 needs attention)",
      }),
    ).toBeInTheDocument();
  });
});

describe("InAppAgentWindow header", () => {
  it("titles the window by the conversation, and an unnamed one as a new chat", () => {
    const { rerender } = render(
      windowElement({
        selectedConversationId: "conversation-1",
        selectedConversationTitle: "  Latency outliers  ",
      }),
    );

    expect(screen.getByText("Latency outliers")).toBeInTheDocument();

    rerender(
      windowElement({
        selectedConversationId: "conversation-1",
        selectedConversationTitle: null,
      }),
    );

    expect(screen.getByText("New chat")).toBeInTheDocument();
  });

  it("toggles expanded on a header double-click, but not from its actions", () => {
    const onExpandedChange = vi.fn();
    render(windowElement({ onExpandedChange }));

    fireEvent.dblClick(screen.getByText("New chat"));
    expect(onExpandedChange).toHaveBeenCalledWith(true);

    fireEvent.dblClick(
      screen.getByRole("button", { name: /^Conversation history/ }),
    );
    expect(onExpandedChange).toHaveBeenCalledTimes(1);
  });
});

describe("ControlledInAppAgentWindow composer", () => {
  beforeEach(() => {
    controlledAgent.value.error = null;
    controlledAgent.value.isRunning = true;
    controlledAgent.value.isSelectedConversationHydrating = false;
    controlledAgent.value.isSubmitting = false;
    controlledAgent.value.pendingToolApprovals = [];
    controlledAgent.value.selectConversation = vi.fn();
    controlledAgent.value.execution = {
      run: null,
      isCancelling: false,
      cancel: vi.fn(),
    };
  });

  it("keeps a draft editable but prevents submitting it while an assistant turn is active", () => {
    const onSubmit = vi.fn().mockResolvedValue(true);
    controlledAgent.value.isRunning = true;
    controlledAgent.value.pendingToolApprovals = [];
    controlledAgent.value.submit = onSubmit;
    render(
      <LayerProvider>
        <ControlledInAppAgentWindow
          isExpanded={false}
          onClose={vi.fn()}
          onDeleteConversation={vi.fn()}
          onExpandedChange={vi.fn()}
        />
      </LayerProvider>,
      { wrapper: ClipboardProvider },
    );

    const input = screen.getByRole("textbox", {
      name: "Message Halo",
    });
    fireEvent.change(input, { target: { value: "Follow up" } });

    expect(input).toHaveValue("Follow up");
    expect(input).toBeEnabled();
    expect(screen.getByRole("button", { name: "Ask Halo (↵)" })).toBeDisabled();

    const form = input.closest("form");
    if (!form) {
      throw new Error("Expected the assistant composer to render a form");
    }

    fireEvent.submit(form);
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it("sends a message that replaces a waiting approval, and says so first", () => {
    const onSubmit = vi.fn().mockResolvedValue(true);
    controlledAgent.value.isRunning = false;
    controlledAgent.value.pendingToolApprovals = [
      { id: "approval-1", status: "pending" },
    ];
    controlledAgent.value.submit = onSubmit;
    controlledAgent.value.execution = {
      run: {
        id: "run-1",
        status: InAppAgentRunStatus.AWAITING_APPROVAL,
        errorCode: null,
        cancelRequested: false,
      },
      isCancelling: false,
      cancel: vi.fn(),
    };
    render(
      <LayerProvider>
        <ControlledInAppAgentWindow
          isExpanded={false}
          onClose={vi.fn()}
          onDeleteConversation={vi.fn()}
          onExpandedChange={vi.fn()}
        />
      </LayerProvider>,
      { wrapper: ClipboardProvider },
    );

    const input = screen.getByRole("textbox", { name: "Message Halo" });
    expect(input).toHaveAccessibleDescription(
      /Sending a message cancels the waiting action\./,
    );
    fireEvent.change(input, { target: { value: "Do this instead" } });
    fireEvent.click(screen.getByRole("button", { name: "Ask Halo (↵)" }));

    expect(onSubmit).toHaveBeenCalledWith("Do this instead", undefined);
  });

  it("blocks another turn here but still lets you leave", () => {
    controlledAgent.value.isRunning = false;
    controlledAgent.value.pendingToolApprovals = [{ id: "approval-1" }];
    controlledAgent.value.submit = vi.fn();

    render(
      <LayerProvider>
        <ControlledInAppAgentWindow
          isExpanded={false}
          onClose={vi.fn()}
          onDeleteConversation={vi.fn()}
          onExpandedChange={vi.fn()}
        />
      </LayerProvider>,
      { wrapper: ClipboardProvider },
    );

    expect(screen.getByRole("textbox", { name: "Message Halo" })).toBeEnabled();
    expect(screen.getByRole("button", { name: "Ask Halo (↵)" })).toBeDisabled();
    expect(
      screen.getByRole("button", { name: "Start new conversation" }),
    ).toBeEnabled();
    expect(
      screen.getByRole("button", { name: /^Conversation history/ }),
    ).toBeEnabled();
  });
});

describe("ControlledInAppAgentWindow stop", () => {
  it("flushes the paced reveal and cancels the run from one Stop click", () => {
    const cancel = vi.fn();
    controlledAgent.value.isRunning = true;
    controlledAgent.value.pendingToolApprovals = [];
    controlledAgent.value.execution = {
      run: {
        id: "run-1",
        status: InAppAgentRunStatus.RUNNING,
        errorCode: null,
        cancelRequested: false,
      },
      isCancelling: false,
      cancel,
    };

    render(
      <LayerProvider>
        <ControlledInAppAgentWindow
          isExpanded={false}
          onClose={vi.fn()}
          onDeleteConversation={vi.fn()}
          onExpandedChange={vi.fn()}
        />
      </LayerProvider>,
      { wrapper: ClipboardProvider },
    );

    fireEvent.click(screen.getByRole("button", { name: "Stop" }));

    // Cancelling alone only stops future frames. Without the flush the already
    // buffered block keeps typing out, which reads as "stop did nothing".
    expect(cancel).toHaveBeenCalledOnce();
    expect(finishAnimation).toHaveBeenCalledOnce();
  });
});

describe("ControlledInAppAgentWindow internal session menu", () => {
  beforeAll(() => {
    // jsdom has no ResizeObserver; the menu's scroll gradients observe it.
    vi.stubGlobal(
      "ResizeObserver",
      class {
        observe() {}
        unobserve() {}
        disconnect() {}
      },
    );
  });

  afterAll(() => {
    vi.unstubAllGlobals();
  });

  afterEach(() => {
    sessionEnvironment.enableExperimentalFeatures = false;
    controlledAgent.value.selectedConversationId = undefined;
    controlledAgent.value.isSelectedConversationPersisted = false;
    telemetryProjectQuery.value = {
      data: { projectId: "ai-features-project" },
      isPending: false,
      isError: false,
    };
  });

  function renderControlledWindow() {
    return render(
      <LayerProvider>
        <ControlledInAppAgentWindow
          isExpanded={false}
          onClose={vi.fn()}
          onDeleteConversation={vi.fn()}
          onExpandedChange={vi.fn()}
        />
      </LayerProvider>,
      { wrapper: ClipboardProvider },
    );
  }

  it("offers session actions in the internal view once the conversation is persisted", async () => {
    controlledAgent.value.selectedConversationId = "aconv_1";
    controlledAgent.value.isSelectedConversationPersisted = true;
    const external = renderControlledWindow();

    expect(
      screen.queryByRole("button", { name: "Internal session actions" }),
    ).not.toBeInTheDocument();
    external.unmount();

    sessionEnvironment.enableExperimentalFeatures = true;
    controlledAgent.value.isSelectedConversationPersisted = false;
    const unpersisted = renderControlledWindow();

    expect(
      screen.queryByRole("button", { name: "Internal session actions" }),
    ).not.toBeInTheDocument();
    unpersisted.unmount();

    controlledAgent.value.isSelectedConversationPersisted = true;
    renderControlledWindow();
    fireEvent.click(
      screen.getByRole("button", { name: "Internal session actions" }),
    );

    const menu = await screen.findByRole("menu", {
      name: "Internal session actions",
    });
    expect(within(menu).getByText("Internal")).toBeInTheDocument();
    expect(within(menu).getByText("Copy session ID")).toBeInTheDocument();
    const openSession = within(menu).getByRole("link", {
      name: "Open session in Langfuse",
    });
    expect(openSession).toHaveAttribute(
      "href",
      "/project/ai-features-project/sessions/aconv_1",
    );
    expect(openSession).toHaveAttribute("target", "_blank");
  });

  it("keeps the open-session action inert when the telemetry lookup fails", async () => {
    sessionEnvironment.enableExperimentalFeatures = true;
    controlledAgent.value.selectedConversationId = "aconv_1";
    controlledAgent.value.isSelectedConversationPersisted = true;
    telemetryProjectQuery.value = {
      data: undefined,
      isPending: false,
      isError: true,
    };
    renderControlledWindow();
    fireEvent.click(
      screen.getByRole("button", { name: "Internal session actions" }),
    );

    const menu = await screen.findByRole("menu", {
      name: "Internal session actions",
    });
    expect(within(menu).queryByRole("link")).not.toBeInTheDocument();
    expect(
      within(menu).getByRole("menuitem", { name: "Open session in Langfuse" }),
    ).toHaveAttribute("title", "Could not load the telemetry project.");
  });
});

describe("InAppAgentWindow activity", () => {
  it("keeps one working drawer from the wait through the first activity", () => {
    const userMessage = {
      id: "user-1",
      role: "user" as const,
      content: { type: "text" as const, text: "Summarize recent errors." },
    };
    const { rerender } = render(
      windowElement({
        isAssistantTurnInProgress: true,
        messages: [
          userMessage,
          {
            id: "connecting",
            role: "assistant",
            content: { type: "loading", label: "Connecting..." },
          },
        ],
      }),
    );

    const waitingTrigger = screen.getByRole("button", {
      name: "Working on it",
    });
    expect(waitingTrigger).toBeVisible();
    expect(waitingTrigger).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByText("Connecting...")).not.toBeInTheDocument();
    expect(screen.queryByText("Thinking...")).not.toBeInTheDocument();
    expect(
      screen.queryByRole("status", { name: "Working…" }),
    ).not.toBeInTheDocument();

    fireEvent.click(waitingTrigger);
    expect(waitingTrigger).toHaveAttribute("aria-expanded", "true");

    const reasoning = {
      id: "assistant-reasoning",
      timestamp: new Date("2026-08-06T15:26:26.000Z").getTime(),
      role: "assistant" as const,
      content: {
        type: "reasoning" as const,
        text: "I will inspect the recent errors.",
        isStreaming: false,
      },
    };

    rerender(
      windowElement({
        isAssistantTurnInProgress: true,
        messages: [userMessage, reasoning],
      }),
    );

    const workingTrigger = screen.getByRole("button", {
      name: "Working on it",
    });
    expect(workingTrigger).toBeVisible();
    // The drawer the user opened while waiting is the same drawer now working.
    expect(workingTrigger).toHaveAttribute("aria-expanded", "true");

    rerender(
      windowElement({
        messages: [
          userMessage,
          reasoning,
          {
            id: "assistant-answer",
            runId: "run-1",
            timestamp: new Date("2026-08-06T15:27:17.000Z").getTime(),
            role: "assistant",
            content: { type: "text", text: "Two ingestion retries failed." },
          },
        ],
      }),
    );

    // Settling must not tear the drawer down and collapse it under the user.
    expect(
      screen.getByRole("button", { name: "1 step · 51s" }),
    ).toHaveAttribute("aria-expanded", "true");
  });

  it("labels a completed turn with compact minutes and leftover seconds", () => {
    render(
      windowElement({
        messages: [
          {
            id: "user-1",
            role: "user",
            content: { type: "text", text: "Investigate latency" },
          },
          {
            id: "assistant-reasoning",
            timestamp: new Date("2026-08-06T15:26:26.000Z").getTime(),
            role: "assistant",
            content: {
              type: "reasoning",
              text: "Checking the slow traces.",
              isStreaming: false,
            },
          },
          {
            id: "assistant-conclusion",
            runId: "run-1",
            timestamp: new Date("2026-08-06T15:29:55.000Z").getTime(),
            role: "assistant",
            content: { type: "text", text: "The reranker is the bottleneck." },
          },
        ],
      }),
    );

    expect(
      screen.getByRole("button", { name: "1 step · 3m 29s" }),
    ).toBeVisible();
  });

  it("keeps the activity drawer collapsed and shows technical names when opened", async () => {
    render(
      windowElement({
        isAssistantTurnInProgress: true,
        messages: [
          {
            id: "user-1",
            role: "user",
            content: { type: "text", text: "Why did latency increase?" },
          },
          {
            id: "assistant-reasoning",
            role: "assistant",
            content: {
              type: "reasoning",
              text: "The slowest traces share a reranking step.",
              isStreaming: false,
            },
          },
          {
            id: "assistant-tool-1",
            role: "assistant",
            content: {
              type: "toolGroup",
              tools: [
                {
                  type: "tool",
                  name: "langfuse_getObservation",
                  status: "succeeded",
                  args: "{}",
                },
              ],
            },
          },
          {
            id: "assistant-reasoning-2",
            role: "assistant",
            content: {
              type: "reasoning",
              text: "The reranking step is slow across both outlier traces.",
              isStreaming: false,
            },
          },
          {
            id: "assistant-tool-2",
            role: "assistant",
            content: {
              type: "toolGroup",
              tools: [
                {
                  type: "tool",
                  name: "langfuse_listObservations",
                  status: "running",
                  args: "{}",
                },
              ],
            },
          },
        ],
      }),
    );

    const headline = screen.getByRole("button", {
      name: "Looking at observations",
    });
    expect(headline).toBeVisible();
    expect(headline).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByText("Thought")).not.toBeInTheDocument();
    expect(
      screen.queryByText(
        "The reranking step is slow across both outlier traces.",
      ),
    ).not.toBeInTheDocument();

    fireEvent.click(headline);
    expect(headline).toHaveAttribute("aria-expanded", "true");
    expect(screen.getAllByText("Thought")).toHaveLength(2);
    expect(
      await screen.findByLabelText("getObservation: succeeded"),
    ).toBeVisible();
    expect(screen.getByLabelText("listObservations: running")).toBeVisible();
    expect(screen.queryByText("Calling 1 tool")).not.toBeInTheDocument();
  });
});

describe("InAppAgentWindow composer", () => {
  it("asks for a follow-up once the conversation has a message, and about the page on a fresh one", () => {
    const { rerender } = render(windowElement());

    expect(
      screen.getByRole("textbox", { name: "Message Halo" }),
    ).toHaveAttribute("placeholder", "Ask about these traces…");

    rerender(
      windowElement({
        messages: [
          {
            id: "user-1",
            role: "user",
            content: { type: "text", text: "What failed overnight?" },
          },
          {
            id: "assistant-1",
            role: "assistant",
            content: {
              type: "text",
              text: "Ingestion errors spiked after 2am.",
            },
          },
        ],
      }),
    );

    expect(
      screen.getByRole("textbox", { name: "Message Halo" }),
    ).toHaveAttribute("placeholder", "Ask a follow-up…");
  });

  it("tags the field with the page on screen, except on project home", () => {
    const { rerender } = render(
      windowElement({
        pageContext: getInAppAgentAskPageContext("session"),
      }),
    );

    expect(
      screen.getByRole("textbox", { name: "Message Halo" }),
    ).toHaveAccessibleDescription(/^Page in context:\s*This session$/);

    rerender(
      windowElement({
        pageContext: getInAppAgentAskPageContext(
          "page",
          "/project/project-1/prompts/new",
        ),
      }),
    );
    expect(
      screen.getByRole("textbox", { name: "Message Halo" }),
    ).toHaveAccessibleDescription(/^Page in context:\s*Prompts$/);

    // Project home adds nothing beyond the project.
    rerender(
      windowElement({ pageContext: getInAppAgentAskPageContext("home") }),
    );

    const homeField = screen.getByRole("textbox", { name: "Message Halo" });
    expect(homeField).not.toHaveAccessibleDescription();
    expect(homeField).toHaveAttribute(
      "placeholder",
      "Ask about your traces, costs or scores…",
    );
  });

  it("does not settle mid-turn assistant text while the run is still working", async () => {
    render(
      windowElement({
        isAssistantTurnInProgress: true,
        messages: [
          {
            id: "user-1",
            role: "user",
            content: { type: "text", text: "Cluster the failed traces." },
          },
          {
            id: "assistant-tool",
            role: "assistant",
            content: {
              type: "toolGroup",
              tools: [
                {
                  type: "tool",
                  name: "langfuse_listObservations",
                  status: "succeeded",
                  args: "{}",
                },
              ],
            },
          },
          {
            id: "assistant-mid-turn",
            role: "assistant",
            content: {
              type: "text",
              text: "Let me confirm by inspecting a couple of payloads.",
            },
          },
        ],
      }),
    );

    expect(
      screen.queryByText("Let me confirm by inspecting a couple of payloads."),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Copy message" }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Good response" }),
    ).not.toBeInTheDocument();
    expect(
      screen.getByRole("textbox", { name: "Message Halo" }),
    ).toHaveAttribute("placeholder", "Ask a follow-up…");

    fireEvent.click(
      screen.getByRole("button", { name: "Browsing observations" }),
    );
    expect(
      await screen.findByText(
        "Let me confirm by inspecting a couple of payloads.",
      ),
    ).toBeVisible();
    expect(
      screen.queryByRole("button", { name: "Copy message" }),
    ).not.toBeInTheDocument();
  });

  it("keeps a finished answer visible while the transcript is still revealing", () => {
    render(
      windowElement({
        isAssistantTurnInProgress: true,
        isRunUnsettled: false,
        messages: [
          {
            id: "user-1",
            role: "user",
            content: { type: "text", text: "What changed?" },
          },
          {
            id: "assistant-tool",
            role: "assistant",
            content: {
              type: "toolGroup",
              tools: [
                {
                  type: "tool",
                  name: "langfuse_listObservations",
                  status: "succeeded",
                  args: "{}",
                  result: "{}",
                },
              ],
            },
          },
          {
            id: "assistant-answer",
            role: "assistant",
            content: {
              type: "text",
              text: "Observation volume stayed flat.",
            },
          },
        ],
      }),
    );

    expect(screen.getByText("Observation volume stayed flat.")).toBeVisible();
    expect(
      screen.getByRole("button", { name: "Copy message" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("textbox", { name: "Message Halo" }),
    ).toHaveAttribute("placeholder", "Ask a follow-up…");
  });
});

describe("InAppAgentWindow message actions", () => {
  it("shows actions only for the final answer and copies that text block", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText },
    });
    vi.stubGlobal("ClipboardItem", undefined);

    const activityMessages = [
      {
        id: "user-1",
        role: "user" as const,
        content: { type: "text" as const, text: "Investigate latency" },
      },
      {
        id: "assistant-intro",
        timestamp: new Date("2026-08-06T15:26:26.000Z").getTime(),
        role: "assistant" as const,
        content: {
          type: "text" as const,
          text: "I will inspect the slow traces.",
        },
      },
      {
        id: "assistant-reasoning",
        role: "assistant" as const,
        content: {
          type: "reasoning" as const,
          text: "This private reasoning is not part of the answer.",
          isStreaming: false,
        },
      },
      {
        id: "assistant-tool",
        role: "assistant" as const,
        content: { type: "toolGroup" as const, tools: [] },
      },
    ];
    const finalAnswer = {
      id: "assistant-conclusion",
      runId: "run-1",
      timestamp: new Date("2026-08-06T15:27:17.204Z").getTime(),
      role: "assistant" as const,
      content: {
        type: "text" as const,
        text: "The reranker is the bottleneck.",
      },
    };

    const { rerender } = render(
      windowElement({
        isAssistantTurnInProgress: true,
        messages: activityMessages,
      }),
    );

    const workingTrigger = screen.getByRole("button", {
      name: "Working on it",
    });
    expect(workingTrigger).toHaveAttribute("aria-expanded", "false");
    expect(
      screen.queryByText("I will inspect the slow traces."),
    ).not.toBeInTheDocument();
    expect(screen.getByText("Traces")).toBeVisible();
    expect(
      screen.queryByRole("button", { name: "Copy message" }),
    ).not.toBeInTheDocument();

    rerender(windowElement({ messages: activityMessages.concat(finalAnswer) }));

    const activityTrigger = screen.getByRole("button", {
      name: "2 steps · 51s",
    });
    expect(activityTrigger).toHaveAttribute("aria-expanded", "false");
    expect(
      screen.queryByText("I will inspect the slow traces."),
    ).not.toBeInTheDocument();
    expect(screen.getByText("The reranker is the bottleneck.")).toBeVisible();

    fireEvent.click(activityTrigger);
    expect(activityTrigger).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByText("I will inspect the slow traces.")).toBeVisible();

    const actionRows = screen.getAllByTestId("in-app-agent-message-actions");
    expect(actionRows).toHaveLength(1);
    expect(
      screen.getAllByRole("button", { name: "Copy message" }),
    ).toHaveLength(1);
    expect(
      within(actionRows[0]).getByRole("button", { name: "Good response" }),
    ).toBeInTheDocument();
    expect(
      within(actionRows[0]).getByRole("button", { name: "Bad response" }),
    ).toBeInTheDocument();
    expect(actionRows[0].querySelector("time")).toHaveClass("opacity-0");

    fireEvent.click(
      within(actionRows[0]).getByRole("button", {
        name: "Copy message",
      }),
    );

    await waitFor(() => {
      expect(writeText).toHaveBeenCalledWith("The reranker is the bottleneck.");
    });
  });

  it("joins later answer texts into one visible reply after Working", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText },
    });
    vi.stubGlobal("ClipboardItem", undefined);

    const analysis = "The traces are synthetic seed data, not real traffic.";
    const closer = "I've prepared a link to the error-level traces.";

    render(
      windowElement({
        messages: [
          {
            id: "user-1",
            role: "user" as const,
            content: {
              type: "text" as const,
              text: "What is going on with errors?",
            },
          },
          {
            id: "assistant-reasoning",
            timestamp: new Date("2026-08-06T15:26:26.000Z").getTime(),
            role: "assistant" as const,
            content: {
              type: "reasoning" as const,
              text: "I should inspect the error traces first.",
              isStreaming: false,
            },
          },
          {
            id: "assistant-tool",
            role: "assistant" as const,
            content: { type: "toolGroup" as const, tools: [] },
          },
          {
            id: "assistant-analysis",
            timestamp: new Date("2026-08-06T15:27:20.000Z").getTime(),
            role: "assistant" as const,
            content: {
              type: "text" as const,
              text: analysis,
            },
          },
          {
            id: "assistant-closer",
            runId: "run-1",
            timestamp: new Date("2026-08-06T15:27:48.000Z").getTime(),
            role: "assistant" as const,
            content: {
              type: "text" as const,
              text: closer,
            },
          },
        ],
      }),
    );

    const activityTrigger = screen.getByRole("button", {
      name: "1 step · 1m 22s",
    });
    expect(activityTrigger).toHaveAttribute("aria-expanded", "false");
    expect(screen.getByText(analysis)).toBeVisible();
    expect(screen.getByText(closer)).toBeVisible();
    expect(
      screen.queryByText("I should inspect the error traces first."),
    ).not.toBeInTheDocument();

    fireEvent.click(activityTrigger);
    expect(screen.getByText("Thought")).toBeVisible();
    expect(screen.getByText(analysis)).toBeVisible();

    fireEvent.click(screen.getByRole("button", { name: "Copy message" }));

    await waitFor(() => {
      expect(writeText).toHaveBeenCalledWith(`${analysis}\n\n${closer}`);
    });
  });

  it("prefills the composer from composerDraft without auto-submitting and lets the user edit", () => {
    const onSubmit = vi.fn().mockResolvedValue(true);
    const { rerender } = render(
      windowElement({
        composerDraft: { id: 1, text: "Update prompt v2" },
        onSubmit,
      }),
    );

    const textbox = screen.getByRole("textbox");
    expect(textbox).toHaveValue("Update prompt v2");
    expect(onSubmit).not.toHaveBeenCalled();

    fireEvent.change(textbox, {
      target: { value: "Update prompt v2 for refunds" },
    });
    expect(textbox).toHaveValue("Update prompt v2 for refunds");

    rerender(
      windowElement({
        composerDraft: { id: 2, text: "Create an evaluator" },
        onSubmit,
      }),
    );
    expect(textbox).toHaveValue("Create an evaluator");

    fireEvent.change(textbox, { target: { value: "Typed since" } });
    rerender(
      windowElement({
        composerDraft: { id: 3, text: "Refused message", keepsTypedText: true },
        onSubmit,
      }),
    );
    expect(textbox).toHaveValue("Refused message\n\nTyped since");
    expect(onSubmit).not.toHaveBeenCalled();
  });
});
