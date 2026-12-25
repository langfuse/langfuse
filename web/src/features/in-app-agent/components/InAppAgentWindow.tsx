/* eslint-disable @repo/no-length-as-boolean */
/* eslint-disable no-nested-ternary -- Legacy UI usage retained during migration to design-system components. */
"use client";

import {
  type KeyboardEvent,
  type ReactNode,
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import {
  ArrowDown,
  ChevronRight,
  History,
  Maximize2,
  Minimize2,
  Minus,
  Plus,
  Square,
  Trash2,
  X,
} from "@langfuse/icons";
import { Button } from "@/src/components/ui/button";
import { Button as DsButton } from "@/src/components/design-system/Button/Button";
import { ControlledDropdownMenu } from "@/src/components/design-system/ControlledDropdownMenu/ControlledDropdownMenu";
import { Tag } from "@/src/components/design-system/Tag/Tag";
import { Tooltip } from "@/src/components/design-system/Tooltip/Tooltip";
import { cn } from "@/src/utils/tailwind";
import { useIsHandheld } from "@/src/hooks/use-mobile";
import { formatApproximateDuration } from "@/src/fns/formatting/formatApproximateDuration.pure";
import {
  type InAppAgentMessageContent,
  type InAppAgentMessageRole,
} from "./InAppAgentMessage";
import type { InAppAgentMessageFeedbackValue } from "../schema";
import {
  IN_APP_AGENT_GENERIC_ERROR_MESSAGE,
  IN_APP_AGENT_QUESTIONNAIRE_TOOL_NAME,
  type InAppAgentApprovalMode,
  type InAppAgentQuestionnaireAnswers,
  type InAppAgentQuestionnaireQuestion,
} from "@langfuse/shared/in-app-agent";
import type { PageContext } from "../fns/getInAppAgentAskPageContext";
import type { InAppAgentActivityByConversationId } from "@/src/features/in-app-agent/lib/inAppAgentActivity";
import type { SettledActivityOutcome } from "@/src/features/in-app-agent/lib/backgroundExecutionSession";
import { ConversationActivityIndicator } from "@/src/features/in-app-agent/components/ConversationActivityIndicator";
import { InAppAgentBackgroundHint } from "@/src/features/in-app-agent/components/InAppAgentBackgroundHint";
import { InAppAgentNotice } from "@/src/features/in-app-agent/components/InAppAgentNotice";
import { commitsImeComposition } from "@/src/utils/commitsImeComposition.pure";
import { useInAppAgentBackgroundHint } from "@/src/features/in-app-agent/lib/useInAppAgentBackgroundHint";
import { InAppAgentToolCallCard } from "@/src/features/in-app-agent/components/InAppAgentToolCallCard";
import { InAppAgentApprovalModeMenu } from "./InAppAgentApprovalModeMenu";
import { InAppAgentQuestionnaireCard } from "@/src/features/in-app-agent/components/InAppAgentQuestionnaireCard/InAppAgentQuestionnaireCard";
import { parseQuestionnaireQuestions } from "@/src/features/in-app-agent/components/InAppAgentQuestionnaireCard/fns/parseQuestionnaireQuestions";
import { InAppAgentConversationMessages } from "./InAppAgentConversationMessages";
import {
  InAppAgentQueuedMessages,
  type InAppAgentQueuedMessage,
} from "./InAppAgentQueuedMessages";
import {
  buildConversationDisplayItems,
  type ConversationDisplayItem,
} from "@/src/features/in-app-agent/fns/buildConversationDisplayItems";
import {
  type InAppAgentError,
  type InAppAgentToolCallContent,
  isInAppAgentRateLimited,
} from "@/src/features/in-app-agent/components/utils/utils";
import styles from "./InAppAgentWindow.module.css";
import {
  IN_APP_AGENT_QUICK_ACTION_CONTEXTS,
  IN_APP_AGENT_QUICK_ACTION_CONTEXT_LABELS,
  getInAppAgentQuickActions,
  isInAppAgentQuickActionContext,
  type InAppAgentQuickAction,
  type InAppAgentQuickActionContext,
  type InAppAgentSubmitOptions,
} from "@/src/features/in-app-agent/quickActions";
import { usePostHogClientCapture } from "@/src/features/posthog-analytics/usePostHogClientCapture";
import { Tabs } from "@/src/components/design-system/Tabs/Tabs";
import { HaloIcon } from "@/src/features/in-app-agent/components/HaloIcon";
import { InAppAgentAskButton } from "@/src/features/in-app-agent/components/InAppAgentAskButton";
import type { InAppAgentComposerDraft } from "@/src/features/in-app-agent/components/InAppAiAgentProvider";

const AUTO_SCROLL_THRESHOLD_PX = 50;
// A starter previews its prompt from the pointer or from keyboard focus.
type StarterPreviewSource = "pointer" | "focus";
const NO_STARTER_PREVIEW: Record<StarterPreviewSource, string | null> = {
  pointer: null,
  focus: null,
};
const SCROLL_DIRECTION_TOLERANCE_PX = 1;
function isViewportNearBottom(viewport: HTMLElement) {
  return (
    viewport.scrollHeight - viewport.scrollTop - viewport.clientHeight <=
    AUTO_SCROLL_THRESHOLD_PX
  );
}

function scrollViewportToBottom(
  viewport: HTMLDivElement | null,
  behavior: ScrollBehavior = "auto",
) {
  if (!viewport) {
    return;
  }

  viewport.scrollTo({
    top: viewport.scrollHeight,
    behavior,
  });
}

function InAppAgentQuickActionPicker({
  focusedActions,
  initialContext,
  isDisabled,
  onPreviewPrompt,
  onSelectAction,
}: {
  focusedActions?: readonly InAppAgentQuickAction[];
  initialContext: InAppAgentQuickActionContext;
  isDisabled: boolean;
  /** Prompt of the hovered or focused starter, null once it leaves. */
  onPreviewPrompt: (
    source: StarterPreviewSource,
    prompt: string | null,
  ) => void;
  onSelectAction: (
    action: InAppAgentQuickAction,
    context: InAppAgentQuickActionContext,
    position: number,
  ) => void;
}) {
  const [selectedContext, setSelectedContext] = useState(initialContext);
  const selectedActions =
    selectedContext === initialContext && focusedActions?.length
      ? focusedActions
      : getInAppAgentQuickActions(selectedContext);

  return (
    <>
      <div className="w-full">
        <Tabs
          value={selectedContext}
          onValueChange={(value) => {
            if (isInAppAgentQuickActionContext(value)) {
              // The starters under the pointer are replaced without a leave.
              onPreviewPrompt("pointer", null);
              setSelectedContext(value);
            }
          }}
        >
          <div className="max-w-full min-w-0 overflow-x-auto">
            <Tabs.List aria-label="Quick action category" variant="underline">
              {IN_APP_AGENT_QUICK_ACTION_CONTEXTS.map((context) => (
                <Tabs.Trigger
                  key={context}
                  value={context}
                  disabled={isDisabled}
                  label={IN_APP_AGENT_QUICK_ACTION_CONTEXT_LABELS[context]}
                />
              ))}
            </Tabs.List>
          </div>
        </Tabs>
      </div>
      <div className="mt-3 grid w-full grid-cols-1 gap-1">
        {selectedActions.map((action, position) => (
          <Button
            key={action.id}
            type="button"
            variant="secondary"
            className="group h-9 w-full justify-between gap-2 rounded-lg px-3 text-left"
            disabled={isDisabled}
            onMouseEnter={() => {
              onPreviewPrompt("pointer", action.prompt);
            }}
            onMouseLeave={() => {
              onPreviewPrompt("pointer", null);
            }}
            onFocus={() => {
              onPreviewPrompt("focus", action.prompt);
            }}
            onBlur={() => {
              onPreviewPrompt("focus", null);
            }}
            onClick={() => {
              onSelectAction(action, selectedContext, position);
            }}
          >
            <span className="text-muted-foreground">{action.label}</span>
            <ChevronRight
              aria-hidden="true"
              size="base"
              color="muted"
              __rawClassName="shrink-0 transition-transform group-hover:translate-x-0.5"
            />
          </Button>
        ))}
      </div>
    </>
  );
}

const subscribeToPlatform = () => () => undefined;
const getIsMac = () => navigator.userAgent.includes("Mac");
const getServerIsMac = () => false;

/** What the field shows: the typed text, until a newer draft arrives. */
function getComposerInput(
  typed: { draftId: number | null; text: string },
  draft: InAppAgentComposerDraft | null,
): string {
  if (!draft || draft.id === typed.draftId) {
    return typed.text;
  }

  return draft.keepsTypedText && typed.text.trim()
    ? `${draft.text}\n\n${typed.text}`
    : draft.text;
}

/** The previewed starter prompt stands in for the placeholder. */
function getComposerPlaceholder({
  hasPromptPreview,
  hasUserMessage,
  pagePlaceholder,
  queueShortcut,
}: {
  hasPromptPreview: boolean;
  hasUserMessage: boolean;
  pagePlaceholder: string;
  /** Set while a turn runs and a follow-up can be queued. */
  queueShortcut: string | null;
}) {
  if (hasPromptPreview) {
    return undefined;
  }
  if (queueShortcut) {
    return `Press ${queueShortcut} to queue a follow-up`;
  }
  if (hasUserMessage) {
    return "Ask a follow-up…";
  }
  return pagePlaceholder;
}

export type InAppAgentWindowMessage = {
  id: string;
  feedbackMessageId?: string;
  runId?: string;
  timestamp?: number;
  role: InAppAgentMessageRole;
  content: InAppAgentMessageContent;
};

/**
 * Owns the conversation viewport and everything about following it: whether we
 * are pinned to the newest message, the `Latest` escape hatch, and the smooth
 * scroll it starts. Mount this keyed by conversation so switching gives it a
 * fresh scroll position instead of an effect that resets one.
 */
function ConversationScroller({
  children,
  displayItems,
}: {
  children: ReactNode;
  /** What is actually rendered, so the height can only change with it. Keying
   * on the raw messages misses a turn that settles without new messages and
   * reveals its answer. */
  displayItems: ConversationDisplayItem[];
}) {
  const viewportRef = useRef<HTMLDivElement>(null);
  // Sticky intent to follow, which survives scrolling down through the middle
  // of the transcript; `isAtLatest` only says whether the pill is needed.
  const isAutoScrollAttachedRef = useRef(true);
  const isScrollingToLatestRef = useRef(false);
  const previousScrollTopRef = useRef(0);
  // The newest user message, rather than the newest message: a turn often
  // appends a placeholder after it, which would mask the send.
  const lastUserMessageId = displayItems.findLast(
    (item) => item.type === "user",
  )?.message.id;
  const [followState, setFollowState] = useState({
    lastUserMessageId,
    isAtLatest: true,
  });
  // Saying something is a request to follow along again, even from far up.
  // Derived rather than keyed on a remount, which would take the transcript —
  // and every drawer the user has opened — down with it.
  const hasNewUserMessage = followState.lastUserMessageId !== lastUserMessageId;
  const isAtLatest = hasNewUserMessage || followState.isAtLatest;
  if (hasNewUserMessage) {
    isAutoScrollAttachedRef.current = true;
  }
  const setIsAtLatest = useCallback(
    (nextIsAtLatest: boolean) => {
      setFollowState({ lastUserMessageId, isAtLatest: nextIsAtLatest });
    },
    [lastUserMessageId],
  );

  useEffect(() => {
    if (isAutoScrollAttachedRef.current) {
      scrollViewportToBottom(viewportRef.current);
    }
  }, [displayItems]);

  useEffect(() => {
    const viewport = viewportRef.current;
    if (!viewport || typeof ResizeObserver === "undefined") {
      return;
    }

    // Content can shrink back under the viewport without a scroll event — a
    // collapsing activity drawer does exactly that.
    const syncIsAtLatest = () => {
      if (isScrollingToLatestRef.current) {
        return;
      }

      if (isViewportNearBottom(viewport)) {
        isAutoScrollAttachedRef.current = true;
        // The raw setter keeps this subscription off `lastUserMessageId`: a
        // resize says nothing about which send we have caught up with.
        setFollowState((state) => ({ ...state, isAtLatest: true }));
      }
    };

    const observer = new ResizeObserver(syncIsAtLatest);
    const content = viewport.firstElementChild;
    if (content) {
      observer.observe(content);
    }
    observer.observe(viewport);

    return () => {
      observer.disconnect();
    };
  }, []);

  return (
    <div className="relative min-h-0 flex-1">
      <div
        ref={viewportRef}
        // `overscroll-contain`: the conversation is the only scroller, so its
        // rubber-band must not chain out to whatever is behind it.
        className="h-full overflow-y-auto overscroll-contain"
        onScroll={(event) => {
          const viewport = event.currentTarget;
          const isNearBottom = isViewportNearBottom(viewport);
          const scrolledUp =
            viewport.scrollTop <
            previousScrollTopRef.current - SCROLL_DIRECTION_TOLERANCE_PX;

          // Our own smooth scroll emits a stream of events on the way down;
          // only arriving, or the user overriding it, ends that.
          if (isScrollingToLatestRef.current) {
            if (isNearBottom) {
              isScrollingToLatestRef.current = false;
              isAutoScrollAttachedRef.current = true;
              setIsAtLatest(true);
            } else if (scrolledUp) {
              isScrollingToLatestRef.current = false;
              isAutoScrollAttachedRef.current = false;
              setIsAtLatest(false);
            }

            previousScrollTopRef.current = viewport.scrollTop;
            return;
          }

          if (scrolledUp && !isNearBottom) {
            isAutoScrollAttachedRef.current = false;
          } else if (isNearBottom) {
            isAutoScrollAttachedRef.current = true;
          }

          setIsAtLatest(isNearBottom);
          previousScrollTopRef.current = viewport.scrollTop;
        }}
      >
        {children}
      </div>
      {/* The transcript fades into the composer gutter rather than ending on a
          hard cut. Above the "Latest" pill in DOM order so the pill stays crisp. */}
      <div
        aria-hidden="true"
        className="from-background pointer-events-none absolute inset-x-0 bottom-0 h-6 bg-linear-to-t to-transparent"
      />
      {!isAtLatest ? (
        <Button
          type="button"
          variant="outline"
          size="sm"
          aria-label="Scroll to latest message"
          className="bg-background absolute bottom-3 left-1/2 z-10 h-7 -translate-x-1/2 rounded-full px-3 shadow-sm"
          onClick={() => {
            isAutoScrollAttachedRef.current = true;
            isScrollingToLatestRef.current = true;
            setIsAtLatest(true);
            const prefersReducedMotion =
              typeof window.matchMedia === "function" &&
              window.matchMedia("(prefers-reduced-motion: reduce)").matches;
            scrollViewportToBottom(
              viewportRef.current,
              prefersReducedMotion ? "auto" : "smooth",
            );
          }}
        >
          <ArrowDown size="base" color="default" />
          Latest
        </Button>
      ) : null}
    </div>
  );
}

export type InAppAgentWindowConversation = {
  id: string;
  title: string | null;
  updatedAt: Date;
};

type InAppAgentWindowCloseButtonProps =
  | {
      showCloseButton: false;
      onClose?: () => void;
    }
  | {
      showCloseButton?: true;
      onClose: () => void;
    };

type InAppAgentWindowNotice = {
  text: string;
  tone: "info" | "warning";
};

export type InAppAgentWindowExecutionUi = {
  notice: InAppAgentWindowNotice | null;
  /** How the latest settled turn ended. Earlier turns stay "worked". */
  activityOutcome?: SettledActivityOutcome;
  stop: {
    status: "available" | "stopping";
    onStop: () => void;
  } | null;
};

export type InAppAgentWindowProps = {
  composerDraft?: InAppAgentComposerDraft | null;
  conversations: InAppAgentWindowConversation[];
  /** Per-conversation attention state, for the recent-conversation indicators. */
  activityByConversationId: InAppAgentActivityByConversationId;
  error: InAppAgentError | null;
  executionUi: InAppAgentWindowExecutionUi;
  hasMoreConversations: boolean;
  isAssistantTurnInProgress: boolean;
  /** True while the run itself is unfinished. Reveal animation of a finished
   * turn must not hide the answer. Defaults to `isAssistantTurnInProgress`. */
  isRunUnsettled?: boolean;
  /** The run has stopped on a tool approval, so the open turn is parked on the
   * user rather than working. */
  isAwaitingApproval?: boolean;
  /** Sending a message now cancels the waiting approval and starts a new turn. */
  canReplaceApproval?: boolean;
  /** Full page rather than docked: the conversation sits in a centered
   * reading column and the main header actions carry their labels. */
  isExpanded: boolean;
  /** Shows the header bar above the conversation. */
  showHeader?: boolean;
  /** Shows the conversation title on the left of the header bar. When false,
   * `titleActions` moves to the right action cluster alongside layout controls. */
  showHeaderTitle?: boolean;
  /** Shows the dock/full-page toggle in the header and enables header double-click toggling. */
  showLayoutToggle?: boolean;
  /** Shows the recent-conversations history dropdown in the header. */
  showConversationHistory?: boolean;
  /** Shows the "New" conversation button in the header when a conversation is active. */
  showNewConversationButton?: boolean;
  isConversationInteractionDisabled: boolean;
  /** Distinguishes a loading transcript from an empty conversation. */
  isSelectedConversationHydrating: boolean;
  isLoadingMoreConversations: boolean;
  messages: InAppAgentWindowMessage[];
  onExpandedChange: (isExpanded: boolean) => void;
  onDeleteConversation: (conversation: InAppAgentWindowConversation) => void;
  onLoadMoreConversations: () => void;
  onNewConversation: () => void;
  onApproveToolCall: (approvalId: string) => Promise<void>;
  onAlwaysAllowToolCall?: (approvalId: string) => Promise<void>;
  /** Shows the approval mode menu in the composer and the auto mode switch on cards. */
  approvalMode?: InAppAgentApprovalMode;
  onApprovalModeChange?: (mode: InAppAgentApprovalMode) => void;
  onApproveWithAutoMode?: (approvalId: string) => Promise<void>;
  onRejectToolCall: (approvalId: string) => Promise<void>;
  onAnswerQuestionnaire: (
    approvalId: string,
    answers: InAppAgentQuestionnaireAnswers,
  ) => Promise<void>;
  onOpenConversationHistory: () => void;
  onSelectConversation: (conversationId: string) => void;
  onSubmit: (
    input: string,
    options?: InAppAgentSubmitOptions,
  ) => boolean | Promise<boolean>;
  /** Lets the composer queue follow-ups while a turn runs. */
  messageQueue?: {
    messages: readonly InAppAgentQueuedMessage[];
    /** Null while the turn waits on a tool approval, which can't be queued behind. */
    onQueue: ((input: string) => Promise<boolean>) | null;
    onRemove: (messageId: string) => void;
  };
  onSubmitFeedback: (params: {
    messageId: string;
    runId: string;
    value: InAppAgentMessageFeedbackValue | null;
    comment?: string | null;
  }) => Promise<void>;
  pageContext: PageContext;
  quickActionContext: InAppAgentQuickActionContext;
  focusedQuickActions?: readonly InAppAgentQuickAction[];
  quickActionResetKey: string;
  selectedConversationId: string | undefined;
  /** Titles the window. Null until the server has named the conversation,
   * which is when "New chat" shows instead. */
  selectedConversationTitle: string | null;
  /** Rendered right after the title. */
  titleActions?: ReactNode;
} & InAppAgentWindowCloseButtonProps;

function InAppAgentRateLimitError({
  error,
  isExpanded,
}: {
  error: Extract<InAppAgentError, { type: "rate_limit" }>;
  isExpanded: boolean;
}) {
  const [secondsRemaining, setSecondsRemaining] = useState(() =>
    Math.ceil((error.retryAt - Date.now()) / 1_000),
  );

  useEffect(() => {
    const interval = window.setInterval(() => {
      const secondsRemaining = Math.ceil((error.retryAt - Date.now()) / 1_000);
      setSecondsRemaining(secondsRemaining);

      if (secondsRemaining <= 1) {
        window.clearInterval(interval);
      }
    }, 1_000);

    return () => {
      window.clearInterval(interval);
    };
  }, [error.retryAt]);

  return (
    <InAppAgentNotice
      isExpanded={isExpanded}
      role="alert"
      tone="neutral"
      title="You've reached the Halo request limit"
    >
      Try again in about {formatApproximateDuration(secondsRemaining)}.
    </InAppAgentNotice>
  );
}

function InAppAgentIssueNotice({ isExpanded }: { isExpanded: boolean }) {
  return (
    <InAppAgentNotice isExpanded={isExpanded} role="alert" tone="danger">
      {IN_APP_AGENT_GENERIC_ERROR_MESSAGE}
    </InAppAgentNotice>
  );
}

export function InAppAgentWindow(props: InAppAgentWindowProps) {
  const {
    activityByConversationId,
    composerDraft = null,
    conversations,
    error,
    executionUi,
    hasMoreConversations,
    isAssistantTurnInProgress,
    isRunUnsettled = isAssistantTurnInProgress,
    isAwaitingApproval = false,
    canReplaceApproval = false,
    isConversationInteractionDisabled,
    isLoadingMoreConversations,
    isSelectedConversationHydrating,
    messages,
    onDeleteConversation,
    onExpandedChange,
    onLoadMoreConversations,
    onNewConversation,
    onApproveToolCall,
    onAlwaysAllowToolCall,
    approvalMode,
    onApprovalModeChange,
    onApproveWithAutoMode,
    onRejectToolCall,
    onAnswerQuestionnaire,
    onOpenConversationHistory,
    onSelectConversation,
    onSubmit,
    messageQueue,
    onSubmitFeedback,
    focusedQuickActions,
    quickActionContext,
    quickActionResetKey,
    pageContext,
    selectedConversationId,
    selectedConversationTitle,
    showConversationHistory = true,
    showHeader = true,
    showHeaderTitle = true,
    showLayoutToggle = true,
    showNewConversationButton = true,
    titleActions,
  } = props;
  const pageTagId = useId();
  const replaceApprovalHintId = useId();
  const capture = usePostHogClientCapture();
  // A phone renders the assistant full-screen (see InAppAgentDockLayout), so
  // it never auto-focuses — that springs the keyboard over the conversation.
  const isHandheld = useIsHandheld();
  // Full-screen has no full-page variant. Narrowing a desktop window into
  // handheld while full page would otherwise keep the full-page layout with
  // no toggle left to undo it; the prop survives, so widening restores it.
  const isExpanded = props.isExpanded && !isHandheld;
  const layoutToggleLabel = isExpanded ? "Dock to side" : "Open full page";
  const isRateLimited = isInAppAgentRateLimited(error);
  const isComposerDisabled = isConversationInteractionDisabled;
  const isSubmitDisabled =
    isComposerDisabled ||
    isRateLimited ||
    (isAssistantTurnInProgress && !canReplaceApproval);
  // While a turn runs, ⌘/Ctrl+Enter lines a message up behind it; plain Enter
  // stays blocked.
  const canQueue =
    messageQueue?.onQueue != null &&
    selectedConversationId !== undefined &&
    isAssistantTurnInProgress &&
    !isComposerDisabled &&
    !isRateLimited;
  const backgroundNotice = executionUi.notice;
  const executionStop = executionUi.stop;
  const canStopRun = executionStop !== null && isAssistantTurnInProgress;
  const isCancellingRun = executionStop?.status === "stopping";
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const lastFocusedDraftIdRef = useRef<number | null>(null);
  const previousIsInputDisabledRef = useRef(isComposerDisabled);
  const previousIsAssistantTurnInProgressRef = useRef(
    isAssistantTurnInProgress,
  );
  const [draftState, setDraftState] = useState<{
    draftId: number | null;
    text: string;
  }>(() => ({
    draftId: composerDraft?.id ?? null,
    text: composerDraft?.text ?? "",
  }));
  const input = getComposerInput(draftState, composerDraft);
  const setInput = (nextValue: string | ((current: string) => string)) => {
    setDraftState((current) => {
      const base = getComposerInput(current, composerDraft);
      return {
        draftId: composerDraft?.id ?? null,
        text: typeof nextValue === "function" ? nextValue(base) : nextValue,
      };
    });
  };
  // Prompt of the starter under the pointer, else of the one with keyboard
  // focus. It stands in for the placeholder, so it only previews while the
  // field is empty.
  const [starterPreview, setStarterPreview] = useState(NO_STARTER_PREVIEW);
  const [isConversationHistoryOpen, setIsConversationHistoryOpen] =
    useState(false);
  const [activeHistoryItemId, setActiveHistoryItemId] = useState<string | null>(
    null,
  );
  // Same conversations the launcher counts, narrowed to the ones behind this
  // trigger: the list is the only place to act on them.
  const historyAttentionCount = [...activityByConversationId.values()].filter(
    (entry) => entry.needsAttention,
  ).length;
  const historyAttentionSuffix =
    historyAttentionCount > 0
      ? ` (${historyAttentionCount} ${historyAttentionCount === 1 ? "needs" : "need"} attention)`
      : "";
  const hasUserMessage = messages.some((message) => message.role === "user");
  // The starters only show on an empty conversation.
  const promptPreview =
    messages.length === 0 && !input
      ? (starterPreview.pointer ?? starterPreview.focus)
      : null;
  const isMac = useSyncExternalStore(
    subscribeToPlatform,
    getIsMac,
    getServerIsMac,
  );
  const placeholder = getComposerPlaceholder({
    hasPromptPreview: promptPreview !== null,
    hasUserMessage,
    pagePlaceholder: pageContext.placeholder,
    queueShortcut: canQueue ? (isMac ? "⌘↵" : "Ctrl+Enter") : null,
  });
  // A turn in flight belongs to a conversation even before its first message.
  const hasConversation =
    selectedConversationId !== undefined ||
    messages.length > 0 ||
    isAssistantTurnInProgress;
  const conversationTitle = selectedConversationTitle?.trim() || null;
  const pendingToolCalls = messages.flatMap((message) =>
    message.content.type === "toolGroup"
      ? message.content.tools.filter((tool) => tool.approval)
      : [],
  );
  // Rebuilding every turn on each composer keystroke is wasted work: the
  // transcript only changes when the messages or the run's settledness do.
  const displayItems = useMemo(
    () => buildConversationDisplayItems(messages, isRunUnsettled),
    [messages, isRunUnsettled],
  );

  const backgroundHint = useInAppAgentBackgroundHint({
    isRunActive: isAssistantTurnInProgress,
  });
  const isBackgroundHintShown =
    backgroundHint.isVisible && props.onClose !== undefined;
  const hasBlockAboveComposer =
    pendingToolCalls.length > 0 ||
    backgroundNotice !== null ||
    error !== null ||
    isBackgroundHintShown;

  const clearInput = (sentContent: string) => {
    setInput((currentInput) =>
      currentInput.trim() === sentContent ? "" : currentInput,
    );
  };

  const queueInput = (content: string) => {
    const trimmedContent = content.trim();

    const onQueue = messageQueue?.onQueue;
    if (!trimmedContent || !onQueue) {
      return;
    }

    onQueue(trimmedContent)
      .then((queued) => {
        if (queued) {
          clearInput(trimmedContent);
        }
      })
      .catch(() => undefined);
  };

  const submitInput = (content: string, options?: InAppAgentSubmitOptions) => {
    const trimmedContent = content.trim();

    if (!trimmedContent || isSubmitDisabled) {
      return;
    }

    // Sending removes the starters without a leave or blur to clear it.
    setStarterPreview(NO_STARTER_PREVIEW);

    // Read before the parent appends the message: the hint belongs to the
    // message that opens a conversation, not to every turn inside it.
    const startsConversation = !hasUserMessage;

    Promise.resolve(onSubmit(trimmedContent, options))
      .then((submitted) => {
        if (submitted) {
          if (startsConversation) {
            backgroundHint.show();
          }

          clearInput(trimmedContent);
        }
      })
      .catch(() => undefined);
  };

  // Update after refs commit so setInputRef can compare the previous disabled state.
  useEffect(() => {
    previousIsInputDisabledRef.current = isComposerDisabled;
    previousIsAssistantTurnInProgressRef.current = isAssistantTurnInProgress;
  }, [isAssistantTurnInProgress, isComposerDisabled]);

  const setInputRef = useCallback(
    (input: HTMLTextAreaElement | null) => {
      inputRef.current = input;

      // Skip on mobile: refocusing after a turn re-springs the keyboard, even
      // for the quick-action flow that never focused the input.
      const hasNewComposerDraft =
        composerDraft !== null &&
        composerDraft.id !== lastFocusedDraftIdRef.current;
      const shouldRefocusInput =
        ((previousIsInputDisabledRef.current && !isComposerDisabled) ||
          (previousIsAssistantTurnInProgressRef.current &&
            !isAssistantTurnInProgress) ||
          hasNewComposerDraft) &&
        !isHandheld;

      if (input && shouldRefocusInput) {
        if (hasNewComposerDraft) {
          lastFocusedDraftIdRef.current = composerDraft.id;
          const end = input.value.length;
          input.setSelectionRange(end, end);
        }
        input.focus();
      }
    },
    [composerDraft, isAssistantTurnInProgress, isComposerDisabled, isHandheld],
  );

  useEffect(() => {
    const textarea = inputRef.current;

    if (!textarea) {
      return;
    }

    textarea.style.height = "auto";
    textarea.style.height = `${Math.min(textarea.scrollHeight, 160)}px`;
  }, [input]);

  return (
    <section
      aria-label="Halo"
      // No chrome of its own: the dock, the full page and the phone drawer
      // each supply the frame.
      className="bg-background flex h-full min-h-0 w-full min-w-0 flex-col overflow-hidden"
    >
      {showHeader ? (
        <header
          className={cn(
            "bg-card flex h-11 shrink-0 items-center justify-between gap-2 border-b py-1 pr-2 pl-3.5",
            // Double-click toggles, so never let it select the title instead.
            !isHandheld && showLayoutToggle && "select-none",
          )}
          onDoubleClick={
            isHandheld || !showLayoutToggle
              ? undefined
              : (event) => {
                  // The action cluster owns its own double-clicks.
                  if (
                    event.target instanceof Element &&
                    event.target.closest("button")
                  ) {
                    return;
                  }

                  onExpandedChange(!isExpanded);
                }
          }
        >
          {showHeaderTitle ? (
            <div className="flex min-w-0 flex-1 items-center gap-2">
              {conversationTitle ? (
                <p
                  className="min-w-0 truncate text-base font-bold"
                  title={conversationTitle}
                >
                  {conversationTitle}
                </p>
              ) : (
                <p className="shrink-0 text-base font-bold">New chat</p>
              )}
              {titleActions ? (
                <div className="flex shrink-0 items-center">{titleActions}</div>
              ) : null}
            </div>
          ) : (
            <div className="min-w-0 flex-1" />
          )}
          <div className="flex shrink-0 items-center gap-1">
            {!showHeaderTitle && titleActions ? (
              <div className="flex shrink-0 items-center">{titleActions}</div>
            ) : null}
            {showNewConversationButton && hasConversation ? (
              <Tooltip
                label="Start new conversation"
                delay={100}
                hoverableContent={false}
              >
                {({ getTriggerProps }) => (
                  <Button
                    {...getTriggerProps()}
                    type="button"
                    variant="ghost"
                    size={isExpanded ? "sm" : "icon"}
                    className={cn(
                      "shrink-0",
                      isExpanded ? "h-7 gap-1.5 px-2" : "size-7",
                    )}
                    onClick={onNewConversation}
                    aria-label="Start new conversation"
                  >
                    <Plus size="base" color="default" />
                    {isExpanded ? <span>New</span> : null}
                  </Button>
                )}
              </Tooltip>
            ) : null}
            {showConversationHistory ? (
              <ControlledDropdownMenu
                title="Recent conversations"
                emptyText="No conversations yet"
                placement="bottom-end"
                width="wide"
                maxHeight={320}
                activeItemId={activeHistoryItemId}
                onActiveItemChange={setActiveHistoryItemId}
                open={isConversationHistoryOpen}
                onOpenChange={(nextOpen) => {
                  setIsConversationHistoryOpen(nextOpen);

                  if (nextOpen) {
                    onOpenConversationHistory();
                  }
                }}
                items={conversations.map((conversation) => {
                  const activityState = activityByConversationId.get(
                    conversation.id,
                  )?.state;

                  return {
                    type: "item",
                    id: conversation.id,
                    title:
                      conversation.title?.trim() || "Untitled conversation",
                    selected: conversation.id === selectedConversationId,
                    badge: activityState ? (
                      <ConversationActivityIndicator state={activityState} />
                    ) : undefined,
                    onClick: () => {
                      onSelectConversation(conversation.id);
                    },
                    secondaryAction: {
                      icon: Trash2,
                      ariaLabel: "Delete conversation",
                      // Deleting cancels the conversation's activity, so activity alone doesn't disable it.
                      disabled: isConversationInteractionDisabled
                        ? {
                            reason:
                              "Conversation interactions are unavailable.",
                          }
                        : undefined,
                      onClick: () => {
                        onDeleteConversation(conversation);
                      },
                    },
                  };
                })}
                footerItems={
                  hasMoreConversations
                    ? [
                        {
                          type: "item",
                          id: "load-more",
                          title: isLoadingMoreConversations
                            ? "Loading..."
                            : "Load more",
                          disabled: isLoadingMoreConversations
                            ? { reason: "Loading more conversations." }
                            : undefined,
                          onClick: onLoadMoreConversations,
                        },
                      ]
                    : undefined
                }
              >
                {({ getTriggerProps: getMenuTriggerProps }) => (
                  <Tooltip
                    label="Conversation history"
                    delay={100}
                    hoverableContent={false}
                  >
                    {({ getTriggerProps }) => (
                      <Button
                        {...getTriggerProps(getMenuTriggerProps())}
                        type="button"
                        variant="ghost"
                        size={isExpanded ? "sm" : "icon"}
                        className={cn(
                          "shrink-0",
                          isExpanded ? "h-7 gap-1.5 px-2" : "size-7",
                        )}
                        // Conversations owed a look are counted in the name only.
                        aria-label={`Conversation history${historyAttentionSuffix}`}
                      >
                        <History size="base" color="default" />
                        {isExpanded ? <span>History</span> : null}
                      </Button>
                    )}
                  </Tooltip>
                )}
              </ControlledDropdownMenu>
            ) : null}
            {/* Mobile is always full-screen, so there is no layout to switch. */}
            {!isHandheld && showLayoutToggle ? (
              <Tooltip
                label={layoutToggleLabel}
                delay={100}
                hoverableContent={false}
              >
                {({ getTriggerProps }) => (
                  <Button
                    {...getTriggerProps()}
                    type="button"
                    variant="ghost"
                    size="icon"
                    className="size-7"
                    aria-label={layoutToggleLabel}
                    onClick={() => {
                      onExpandedChange(!isExpanded);
                    }}
                  >
                    {isExpanded ? (
                      <Minimize2 size="base" color="default" />
                    ) : (
                      <Maximize2 size="base" color="default" />
                    )}
                  </Button>
                )}
              </Tooltip>
            ) : null}
            {props.showCloseButton !== false ? (
              <Tooltip
                label={isHandheld ? "Close Halo" : "Minimize Halo"}
                delay={100}
                hoverableContent={false}
              >
                {({ getTriggerProps }) => (
                  <Button
                    {...getTriggerProps()}
                    type="button"
                    variant="ghost"
                    size="icon"
                    className="size-7"
                    // Full-screen has nothing to minimize into, and with no
                    // drag-to-dismiss this is the only way out.
                    aria-label={isHandheld ? "Close Halo" : "Minimize Halo"}
                    onClick={props.onClose}
                  >
                    {isHandheld ? (
                      <X size="base" color="default" />
                    ) : (
                      <Minus size="base" color="default" />
                    )}
                  </Button>
                )}
              </Tooltip>
            ) : null}
          </div>
        </header>
      ) : null}
      <div className="relative flex min-h-0 flex-1 flex-col">
        <ConversationScroller
          key={selectedConversationId}
          displayItems={displayItems}
        >
          <div
            className={cn(
              "flex min-h-full w-full flex-col px-3 pt-4",
              // The starters of an empty conversation sit close to the field.
              messages.length === 0 ? "pb-4.5" : "pb-4",
            )}
          >
            {/* Same column as the composer, so both share edges at any width. */}
            <div
              className={cn(
                "flex w-full flex-1 flex-col",
                isExpanded && "mx-auto max-w-3xl",
              )}
            >
              {/* An empty transcript that is still loading is not an empty
                  conversation. Offering the welcome screen and its quick actions
                  mid-switch flashes the wrong thing and invites a click that
                  would start a turn in the conversation being left behind. */}
              {messages.length === 0 &&
              isSelectedConversationHydrating ? null : messages.length === 0 ? (
                <div className="flex w-full flex-1 flex-col justify-end gap-7 px-1">
                  <div className="flex flex-col items-center gap-1.5 text-center">
                    <HaloIcon variant="intro" />
                    <h2 className="mt-2 text-xl font-bold">
                      What do you want to know?
                    </h2>
                  </div>
                  <div>
                    <InAppAgentQuickActionPicker
                      key={`${selectedConversationId ?? "new"}:${quickActionResetKey}`}
                      focusedActions={focusedQuickActions}
                      initialContext={quickActionContext}
                      isDisabled={isSubmitDisabled}
                      onPreviewPrompt={(source, prompt) => {
                        setStarterPreview((current) => ({
                          ...current,
                          [source]: prompt,
                        }));
                      }}
                      onSelectAction={(action, context, position) => {
                        capture("in_app_agent:quick_action_started", {
                          quickActionKey: action.id,
                          quickActionCategory: context,
                          position,
                        });
                        submitInput(action.prompt);
                      }}
                    />
                  </div>
                </div>
              ) : null}

              <InAppAgentConversationMessages
                displayItems={displayItems}
                isExpanded={isExpanded}
                isAwaitingApproval={isAwaitingApproval}
                isConversationInteractionDisabled={
                  isConversationInteractionDisabled
                }
                activityOutcome={executionUi.activityOutcome}
                onSubmitFeedback={onSubmitFeedback}
              />
            </div>
          </div>
        </ConversationScroller>
        {pendingToolCalls.length > 0 ? (
          <div className="shrink-0 px-3 pt-1.5 pb-2">
            <div
              className={cn(
                "flex flex-col gap-2",
                isExpanded && "mx-auto max-w-3xl",
              )}
            >
              {pendingToolCalls.map((tool, index) => (
                <PendingToolCallCard
                  key={`${tool.approval?.id ?? tool.name}-${index}`}
                  tool={tool}
                  isCompact={!isExpanded}
                  isDisabled={isRateLimited}
                  onApproveToolCall={onApproveToolCall}
                  onAlwaysAllowToolCall={onAlwaysAllowToolCall}
                  approvalMode={approvalMode}
                  onApproveWithAutoMode={onApproveWithAutoMode}
                  onAnswerQuestionnaire={onAnswerQuestionnaire}
                  onRejectToolCall={onRejectToolCall}
                />
              ))}
            </div>
          </div>
        ) : null}
        {backgroundNotice ? (
          <InAppAgentNotice
            isExpanded={isExpanded}
            role="status"
            tone={backgroundNotice.tone === "warning" ? "warning" : "neutral"}
          >
            {backgroundNotice.text}
          </InAppAgentNotice>
        ) : null}
        {error?.type === "generic" && (
          <InAppAgentIssueNotice isExpanded={isExpanded} />
        )}
        {isBackgroundHintShown ? (
          <InAppAgentBackgroundHint
            isExpanded={isExpanded}
            onMinimize={() => {
              backgroundHint.hide();
              props.onClose?.();
            }}
          />
        ) : null}
        {error?.type === "rate_limit" && (
          <InAppAgentRateLimitError error={error} isExpanded={isExpanded} />
        )}
        {messageQueue && messageQueue.messages.length > 0 ? (
          <div className={cn("px-3", isExpanded && "mx-auto w-full max-w-3xl")}>
            <InAppAgentQueuedMessages
              messages={messageQueue.messages}
              isPaused={!isAssistantTurnInProgress}
              onRemove={messageQueue.onRemove}
            />
          </div>
        ) : null}
        {/* -mt-px: the run line adds no height above the composer. */}
        {isAssistantTurnInProgress && pendingToolCalls.length === 0 ? (
          <div className="pointer-events-none relative mx-auto -mt-px h-px w-[calc(100%-1.5rem)] max-w-[calc(48rem-0.75rem)] shrink-0 select-none">
            <div className="absolute top-0 h-4 w-full -translate-y-full overflow-hidden">
              <div className="absolute top-0 h-12 w-full bg-radial from-(--color-3) to-transparent to-60% bg-center opacity-25" />
            </div>
            <div className="absolute bottom-0 left-0 h-px w-full overflow-hidden">
              <div
                aria-hidden="true"
                className={cn("h-[4rem]", styles.loadingGradient)}
              />
              {/* Match the assistant surface so the loading animation fades at both edges. */}
              <div className="from-background absolute top-0 right-0 h-full w-1/2 bg-linear-to-l to-transparent" />
              <div className="from-background absolute top-0 left-0 h-full w-1/2 bg-linear-to-r to-transparent" />
            </div>
          </div>
        ) : null}
        <div
          className={cn(
            "px-3 pt-1.5",
            isExpanded ? "pb-6" : "pb-3",
            // A block above the composer already ends 8px above it.
            (isExpanded ||
              isAssistantTurnInProgress ||
              hasBlockAboveComposer) &&
              "pt-0",
          )}
        >
          {/* The composer separates from the transcript by elevation, not by a
              rule: one contrast edge and a lifted surface. */}
          <form
            className={cn(
              "border-border-contrast bg-card focus-within:border-foreground/40 focus-within:ring-foreground/10 relative flex w-full cursor-text flex-col gap-2.5 rounded-xl border pt-3 pr-2.5 pb-2.5 pl-3.5 shadow-md transition-colors focus-within:ring-3",
              isExpanded && "mx-auto max-w-3xl",
            )}
            onClick={() => {
              if (isExpanded) {
                inputRef.current?.focus();
              }
            }}
            onSubmit={(event) => {
              event.preventDefault();
              submitInput(input);
            }}
          >
            <div className="relative w-full">
              {/* A previewed prompt can be longer than the field, and a
                  placeholder cannot be cut off cleanly, so the preview is its
                  own clamped text. */}
              {promptPreview ? (
                <p
                  aria-hidden
                  className="text-foreground-tertiary pointer-events-none absolute inset-x-0 top-0 line-clamp-2 text-base leading-normal"
                >
                  {promptPreview}
                </p>
              ) : null}
              <textarea
                autoFocus={!isExpanded && !isHandheld}
                ref={setInputRef}
                value={input}
                onChange={(event) => {
                  setInput(event.target.value);
                }}
                onKeyDown={(event: KeyboardEvent<HTMLTextAreaElement>) => {
                  if (commitsImeComposition(event.nativeEvent)) {
                    return;
                  }
                  if (
                    canQueue &&
                    event.key === "Enter" &&
                    (event.metaKey || event.ctrlKey)
                  ) {
                    event.preventDefault();
                    queueInput(input);
                    return;
                  }
                  if (event.key === "Enter" && !event.shiftKey) {
                    event.preventDefault();
                    event.currentTarget.form?.requestSubmit();
                  }
                }}
                disabled={isComposerDisabled}
                aria-label="Message Halo"
                aria-describedby={
                  [
                    canReplaceApproval && replaceApprovalHintId,
                    pageContext.tag && pageTagId,
                  ]
                    .filter(Boolean)
                    .join(" ") || undefined
                }
                placeholder={placeholder}
                rows={2}
                className="placeholder:text-foreground-tertiary block max-h-40 w-full resize-none overflow-y-auto border-0 bg-transparent p-0 text-base leading-normal shadow-none ring-0 outline-none focus:ring-0 disabled:cursor-not-allowed disabled:opacity-60"
              />
            </div>
            {canReplaceApproval ? (
              <p
                id={replaceApprovalHintId}
                className="text-muted-foreground text-xs"
              >
                {pendingToolCalls.some(
                  (tool) => tool.name === IN_APP_AGENT_QUESTIONNAIRE_TOOL_NAME,
                )
                  ? "Sending a message cancels the waiting questions."
                  : "Sending a message cancels the waiting action."}
              </p>
            ) : null}
            <div
              className={cn(
                "flex w-full items-center gap-2",
                pageContext.tag ? "justify-between" : "justify-end",
              )}
            >
              {pageContext.tag ? (
                // pt-px puts the tag text on the button label's baseline.
                <p id={pageTagId} className="flex min-w-0 pt-px">
                  <span className="sr-only">Page in context: </span>
                  <Tag
                    text={pageContext.tag.label}
                    icon={pageContext.tag.icon}
                  />
                </p>
              ) : null}
              <div className="flex shrink-0 items-center gap-1">
                {approvalMode && onApprovalModeChange ? (
                  <InAppAgentApprovalModeMenu
                    mode={approvalMode}
                    isRunWorking={
                      isAssistantTurnInProgress &&
                      !isAwaitingApproval &&
                      pendingToolCalls.length === 0
                    }
                    onModeChange={onApprovalModeChange}
                  />
                ) : null}
                {/* Keyed apart: a Stop click must not land on the submit button. */}
                {canStopRun ? (
                  <DsButton
                    key="stop"
                    text={isCancellingRun ? "Stopping" : "Stop"}
                    variant="secondary"
                    icon={Square}
                    disabled={isCancellingRun}
                    onClick={() => {
                      executionStop?.onStop();
                    }}
                  />
                ) : null}
                {!canStopRun || canReplaceApproval ? (
                  <InAppAgentAskButton
                    key="ask"
                    type="submit"
                    disabled={isSubmitDisabled || !input.trim()}
                  />
                ) : null}
              </div>
            </div>
          </form>
        </div>
      </div>
    </section>
  );
}

type PendingToolCallCardProps = {
  tool: InAppAgentToolCallContent;
  isCompact: boolean;
  isDisabled: boolean;
} & Pick<
  InAppAgentWindowProps,
  | "onApproveToolCall"
  | "onAlwaysAllowToolCall"
  | "approvalMode"
  | "onApproveWithAutoMode"
  | "onAnswerQuestionnaire"
  | "onRejectToolCall"
>;

function PendingToolCallCard({
  tool,
  isCompact,
  isDisabled,
  onApproveToolCall,
  onAlwaysAllowToolCall,
  onAnswerQuestionnaire,
  onRejectToolCall,
  approvalMode,
  onApproveWithAutoMode,
}: PendingToolCallCardProps) {
  const isQuestionnaire = tool.name === IN_APP_AGENT_QUESTIONNAIRE_TOOL_NAME;
  const questions = useMemo(
    () => (isQuestionnaire ? parseQuestionnaireQuestions(tool.args) : null),
    [isQuestionnaire, tool.args],
  );

  if (tool.approval && questions) {
    return (
      <PendingQuestionnaireCard
        approval={tool.approval}
        questions={questions}
        isDisabled={isDisabled}
        onAnswerQuestionnaire={onAnswerQuestionnaire}
      />
    );
  }

  // A questionnaire with malformed questions cannot be answered, only declined.
  if (isQuestionnaire) {
    return (
      <InAppAgentToolCallCard
        tool={tool}
        isCompact={isCompact}
        isDisabled={isDisabled}
        onRejectToolCall={onRejectToolCall}
      />
    );
  }

  return (
    <InAppAgentToolCallCard
      tool={tool}
      isCompact={isCompact}
      isDisabled={isDisabled}
      onApproveToolCall={onApproveToolCall}
      onAlwaysAllowToolCall={onAlwaysAllowToolCall}
      onRejectToolCall={onRejectToolCall}
      approvalMode={approvalMode}
      onApproveWithAutoMode={onApproveWithAutoMode}
    />
  );
}

type PendingQuestionnaireCardProps = {
  approval: NonNullable<InAppAgentToolCallContent["approval"]>;
  questions: readonly InAppAgentQuestionnaireQuestion[];
  isDisabled: boolean;
} & Pick<InAppAgentWindowProps, "onAnswerQuestionnaire">;

function PendingQuestionnaireCard({
  approval,
  questions,
  isDisabled,
  onAnswerQuestionnaire,
}: PendingQuestionnaireCardProps) {
  const handleSubmit = (answers: InAppAgentQuestionnaireAnswers) =>
    onAnswerQuestionnaire(approval.id, answers);

  return (
    <InAppAgentQuestionnaireCard
      questions={questions}
      isSubmitting={approval.status === "submitting"}
      isDisabled={isDisabled}
      onSubmit={handleSubmit}
    />
  );
}
