import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type PropsWithChildren,
  type Dispatch,
  type SetStateAction,
} from "react";
import type { AgentSubscriber } from "@ag-ui/client";
import { useSession } from "next-auth/react";
import { useRouter } from "next/router";

import useSessionStorage from "@/src/components/useSessionStorage";
import { createInAppAgentConversationId } from "../ids";
import {
  IN_APP_AGENT_QUESTIONNAIRE_TOOL_NAME,
  AgUiMessageSchema,
  dropEmptyAssistantMessages,
  dropUnpairedAssistantToolCalls,
  type AgUiMessage,
  type InAppAgentApprovalMode,
  type InAppAgentQuestionnaireAnswers,
  type InAppAgentToolInputs,
  type InAppAgentToolApprovalRequest,
} from "@langfuse/shared/in-app-agent";
import { isActiveInAppAgentRunStatus } from "../watchFrames";
import type {
  InAppAgentMessageFeedback,
  InAppAgentMessageFeedbackValue,
  InAppAgentUiMessage,
} from "../schema";
import {
  createInAppAgentDisplayState,
  deserializeInAppAgentDisplayState,
  projectInAppAgentMessagesForDisplay,
  type InAppAgentDisplayState,
} from "@/src/features/in-app-agent/lib/display";
import { useInAppAgentActivity } from "@/src/features/in-app-agent/lib/useInAppAgentActivity";
import {
  getInAppAgentPendingNotificationCards,
  type InAppAgentActivityByConversationId,
} from "@/src/features/in-app-agent/lib/inAppAgentActivity";
import { InAppAgentActivityNotifications } from "@/src/features/in-app-agent/components/InAppAgentActivityNotifications";
import type { InAppAgentQueuedMessage } from "@/src/features/in-app-agent/components/InAppAgentQueuedMessages";
import {
  IN_APP_AGENT_TOOL_ERROR_METADATA_KEY,
  InAppAgentBackgroundClient,
} from "@/src/features/in-app-agent/lib/backgroundAgentClient";
import {
  BackgroundExecutionSessionController,
  isCancellableBackgroundRun,
  type ApprovalDecision,
  type BackgroundExecutionRunView,
  type BackgroundExecutionSession,
  type BackgroundExecutionView,
} from "@/src/features/in-app-agent/lib/backgroundExecutionSession";
import {
  CoalescedIdSet,
  equalIdSets,
} from "@/src/features/in-app-agent/lib/coalescedIdSet";
import {
  type InAppAgentError,
  getInAppAgentError,
  isInAppAgentRateLimited,
  type InAppAiAgentMessage,
} from "@/src/features/in-app-agent/components/utils/utils";
import {
  useEntitlements,
  useHasEntitlement,
} from "@/src/features/entitlements/hooks";
import { useInternalFeaturesEnabled } from "@/src/features/feature-flags/hooks/useInternalFeaturesEnabled";
import { BackgroundExecutionConnectionError } from "@/src/features/in-app-agent/lib/backgroundExecutionErrors";
import { getHaloSectionAccess } from "@/src/features/in-app-agent/fns/getHaloSectionAccess";
import { showErrorToast } from "@/src/features/notifications/showErrorToast";
import { useQueryProjectOrOrganization } from "@/src/features/projects/hooks";
import { api, getTrpcErrorCode } from "@/src/utils/api";
import {
  createInAppAgentScreenContext,
  createInAppAgentUserContext,
} from "@/src/features/in-app-agent/context";
import type { InAppAgentSubmitOptions } from "@/src/features/in-app-agent/quickActions";
import {
  useInAppAgentLayoutMode,
  type InAppAgentLayoutMode,
} from "@/src/features/in-app-agent/lib/useInAppAgentLayoutMode";
import { usePostHogClientCapture } from "@/src/features/posthog-analytics/usePostHogClientCapture";
import { evaluateSetStateAction } from "@/src/utils/evaluate-set-state-action";
import { EnableAiFeaturesDialogController } from "@/src/features/ai-features/components/EnableAiFeaturesDialogController";
import { classifyTrpcToastError } from "@/src/utils/trpcErrorClassification";
import {
  getCompletedToolCalls,
  performToolSideEffectsForCompletedToolCalls,
} from "@/src/features/in-app-agent/components/utils/side-effects";
import { isHaloChatPathname } from "@/src/features/in-app-agent/fns/isHaloChatPathname";
import { getHaloSectionRoute } from "@/src/features/in-app-agent/fns/getHaloSectionRoute";

const SELECTED_CONVERSATION_STORAGE_KEY_PREFIX =
  "langfuse:in-app-ai-agent-selected-conversation";
const OPEN_STORAGE_KEY_PREFIX = "langfuse:in-app-ai-agent-open";
const FEEDBACK_STORAGE_KEY_PREFIX = "langfuse:in-app-ai-agent-feedback";
const EMPTY_MESSAGES: AgUiMessage[] = [];
const EMPTY_BACKGROUND_VIEW: BackgroundExecutionView = {
  messages: EMPTY_MESSAGES,
  displayState: createInAppAgentDisplayState(),
  liveMessageRevision: 0,
  eventCursor: -1,
  currentRun: null,
  pendingToolApprovals: [],
  cancelStatus: "idle",
  attachment: { status: "detached" },
};

export type InAppAgentEntryPoint =
  | "top_nav"
  | "sidebar"
  | "keyboard_shortcut"
  | "command_menu"
  | "dashboard_widget"
  | "new_dashboard"
  | "v4_migration"
  | "evaluators_empty_state"
  | "skill_editor"
  | "topic_facet"
  | "home_composer"
  | "report_cta";

export type InAppAgentComposerDraft = {
  id: number;
  text: string;
  /** Put the text ahead of what the user has typed instead of replacing it. */
  keepsTypedText?: boolean;
};

function useBackgroundExecutionView(
  session: BackgroundExecutionSession | null,
  bootstrapView: BackgroundExecutionView,
): BackgroundExecutionView {
  const subscribe = useCallback(
    (listener: () => void) =>
      session ? session.subscribe(listener) : () => undefined,
    [session],
  );
  const getSnapshot = useCallback(
    () => session?.getSnapshot() ?? bootstrapView,
    [bootstrapView, session],
  );

  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}

const NOOP_CONTEXT: InAppAiAgentContextType = {
  isAvailable: false,
  open: false,
  setOpen: () => undefined,
  openAssistant: () => false,
  prefillAssistant: () => false,
  composerDraft: null,
  isAiFeaturesOff: false,
  layoutMode: "dock-right",
  setLayoutMode: () => undefined,
  isRunning: false,
  isSubmitting: false,
  pendingToolApprovals: [],
  isSelectedConversationHydrating: false,
  isSelectedConversationNotFound: false,
  isSelectedConversationPersisted: false,
  execution: { run: null, isCancelling: false, cancel: () => undefined },
  error: null,
  messages: [],
  liveMessageVersion: 0,
  conversations: [],
  isLoadingConversations: false,
  hasMoreConversations: false,
  isLoadingMoreConversations: false,
  activityByConversationId: new Map(),
  attentionCount: 0,
  selectedConversationId: undefined,
  selectedConversationTitle: null,
  loadMoreConversations: () => undefined,
  invalidateConversations: () => undefined,
  selectConversation: () => undefined,
  deleteConversation: async () => undefined,
  submit: async () => false,
  queuedMessages: [],
  queueMessage: async () => false,
  removeQueuedMessage: () => undefined,
  approveToolCall: async () => undefined,
  approvalMode: undefined,
  setApprovalMode: () => undefined,
  approveWithAutoMode: async () => undefined,
  answerQuestionnaire: async () => undefined,
  rejectToolCall: async () => undefined,
  submitFeedback: async () => undefined,
};

type InAppAiAgentFeedbackByConversationId = Record<
  string,
  Record<string, InAppAgentMessageFeedback>
>;

export type InAppAgentPendingToolApproval = {
  id: string;
  approvalRequest: InAppAgentToolApprovalRequest;
  status: "pending" | "submitting";
  // Present for approvals restored from persisted background events.
  runId?: string;
};

type InAppAgentApprovalScope = NonNullable<ApprovalDecision["approvalScope"]>;

type InAppAiAgentConversation = {
  id: string;
  title: string | null;
  updatedAt: Date;
};

type InAppAiAgentExecution = {
  run: BackgroundExecutionRunView | null;
  isCancelling: boolean;
  cancel: () => void;
};

type InAppAiAgentContextType = {
  isAvailable: boolean;
  open: boolean;
  setOpen: Dispatch<SetStateAction<boolean>>;
  /** Returns false and opens the disabled dialog when AI features are off. */
  openAssistant: (source: InAppAgentEntryPoint) => boolean;
  /** Opens a fresh conversation and prefills the composer without sending. */
  prefillAssistant: (prompt: string, source: InAppAgentEntryPoint) => boolean;
  composerDraft: InAppAgentComposerDraft | null;
  /** The organization has AI features off, so no run can start. */
  isAiFeaturesOff: boolean;
  /** Desktop only; a phone always shows the drawer. */
  layoutMode: InAppAgentLayoutMode;
  setLayoutMode: (layoutMode: InAppAgentLayoutMode) => void;
  isRunning: boolean;
  isSubmitting: boolean;
  pendingToolApprovals: InAppAgentPendingToolApproval[];
  isSelectedConversationHydrating: boolean;
  isSelectedConversationNotFound: boolean;
  /** False until the server acknowledges the selected conversation's first run. */
  isSelectedConversationPersisted: boolean;
  execution: InAppAiAgentExecution;
  error: InAppAgentError | null;
  messages: InAppAiAgentMessage[];
  liveMessageVersion: number;
  conversations: InAppAiAgentConversation[];
  isLoadingConversations: boolean;
  hasMoreConversations: boolean;
  isLoadingMoreConversations: boolean;
  /** Conversations wanting attention, by id. */
  activityByConversationId: InAppAgentActivityByConversationId;
  /** Conversations the user still owes a look, for the launcher badge. */
  attentionCount: number;
  selectedConversationId: string | undefined;
  /** Server-given name of the selected conversation, null until it has one. */
  selectedConversationTitle: string | null;
  loadMoreConversations: () => void;
  invalidateConversations: () => void;
  selectConversation: (conversationId: string | null) => void;
  deleteConversation: (conversationId: string) => Promise<void>;
  submit: (
    content: string,
    options?: InAppAgentSubmitOptions,
  ) => Promise<boolean>;
  /** The selected conversation's follow-ups, sent one per turn as each turn
   * succeeds. After a stopped or failed turn they wait for the next one. */
  queuedMessages: readonly InAppAgentQueuedMessage[];
  /** Queues behind the running turn, or sends now when nothing runs. */
  queueMessage: (content: string) => Promise<boolean>;
  removeQueuedMessage: (messageId: string) => void;
  approveToolCall: (approvalId: string) => Promise<void>;
  /** The selected conversation's mode; undefined until it is persisted. */
  approvalMode: InAppAgentApprovalMode | undefined;
  setApprovalMode: (mode: InAppAgentApprovalMode) => void;
  approveWithAutoMode: (approvalId: string) => Promise<void>;
  answerQuestionnaire: (
    approvalId: string,
    answers: InAppAgentQuestionnaireAnswers,
  ) => Promise<void>;
  rejectToolCall: (approvalId: string) => Promise<void>;
  submitFeedback: (params: {
    messageId: string;
    runId: string;
    value: InAppAgentMessageFeedbackValue | null;
    comment?: string | null;
  }) => Promise<void>;
};

const NO_QUEUED_MESSAGES: readonly InAppAgentQueuedMessage[] = [];

const InAppAiAgentContext = createContext<InAppAiAgentContextType | null>(null);

/** Stable `true` while the project-scoped agent provider is mounted. */
const InAppAiAgentAvailabilityContext = createContext(false);

export type InAppAiAgentProviderProps = PropsWithChildren<{
  defaultOpen?: boolean;
}>;

export function InAppAiAgentProvider({
  children,
  defaultOpen = false,
}: InAppAiAgentProviderProps) {
  const router = useRouter();
  const routerProjectId = router.query.projectId;
  const projectId =
    typeof routerProjectId === "string" ? routerProjectId : undefined;
  const hasInAppAgentEntitlement = useHasEntitlement("in-app-agent");

  if (!projectId || !hasInAppAgentEntitlement) {
    return children;
  }

  return (
    <InAppAiAgentProjectProvider
      key={projectId}
      projectId={projectId}
      defaultOpen={defaultOpen}
    >
      {children}
    </InAppAiAgentProjectProvider>
  );
}

function InAppAiAgentProjectProvider({
  children,
  projectId,
  defaultOpen,
}: InAppAiAgentProviderProps & {
  projectId: string;
}) {
  const session = useSession();
  const userId = session.data?.user?.id ?? null;
  const [open, setOpen] = useSessionStorage<boolean>(
    `${OPEN_STORAGE_KEY_PREFIX}:${projectId}`,
    defaultOpen ?? false,
  );

  // Remount when userId resolves so activity localStorage re-reads the
  // user-scoped ledger key (useLocalStorage only loads on mount).
  return (
    <InAppAiAgentProviderInner
      key={userId ?? "pending-session"}
      projectId={projectId}
      userId={userId}
      open={open}
      setOpen={setOpen}
    >
      {children}
    </InAppAiAgentProviderInner>
  );
}

type InAppAiAgentProviderInnerProps = PropsWithChildren<{
  projectId: string;
  userId: string | null;
  open: boolean;
  setOpen: Dispatch<SetStateAction<boolean>>;
}>;

function InAppAiAgentProviderInner({
  children,
  projectId,
  userId,
  open,
  setOpen,
}: InAppAiAgentProviderInnerProps) {
  const router = useRouter();
  const utils = api.useUtils();
  const capture = usePostHogClientCapture();
  const session = useSession();
  const canUseAssistant = useCanUseInAppAgent();
  const { organization } = useQueryProjectOrOrganization();
  const entitlements = useEntitlements();
  const internalFeaturesEnabled = useInternalFeaturesEnabled();
  const canViewHaloSection = useMemo(
    () =>
      getHaloSectionAccess({
        session: session.data,
        projectId,
        hasOrganization: Boolean(organization),
        entitlements,
        internalFeaturesEnabled,
      }).canViewHaloSection,
    [
      entitlements,
      internalFeaturesEnabled,
      organization,
      projectId,
      session.data,
    ],
  );
  const isHaloChatRoute = isHaloChatPathname(router.pathname);
  const isHaloSectionRoute = getHaloSectionRoute(router.pathname) !== null;
  const routeConversationId =
    isHaloChatRoute && typeof router.query.conversationId === "string"
      ? router.query.conversationId
      : null;
  const isConversationSurfaceVisible = isHaloChatRoute || open;
  const isConversationListVisible =
    isConversationSurfaceVisible || isHaloSectionRoute;
  const haloChatPath = `/project/${encodeURIComponent(projectId)}/halo`;
  const getHaloConversationPath = useCallback(
    (conversationId: string) =>
      `${haloChatPath}/chats/${encodeURIComponent(conversationId)}`,
    [haloChatPath],
  );
  const openEnableDialogRef = useRef<
    ((entryPoint: InAppAgentEntryPoint) => void) | null
  >(null);
  const [_selectedConversationId, setSelectedConversationId] =
    useSessionStorage<string | null>(
      `${SELECTED_CONVERSATION_STORAGE_KEY_PREFIX}:${projectId}`,
      null,
    );
  const [pendingRouteConversation, setPendingRouteConversation] = useState<{
    conversationId: string;
    fromAsPath: string;
  } | null>(null);
  const pendingRouteConversationId =
    pendingRouteConversation?.fromAsPath === router.asPath
      ? pendingRouteConversation.conversationId
      : null;
  const activeConversationId = isHaloChatRoute
    ? (pendingRouteConversationId ?? routeConversationId)
    : _selectedConversationId;
  const [feedbackByConversationId, setFeedbackByConversationId] =
    useSessionStorage<InAppAiAgentFeedbackByConversationId>(
      `${FEEDBACK_STORAGE_KEY_PREFIX}:${projectId}`,
      {},
    );
  const { layoutMode, setLayoutMode, leaveFullPage } =
    useInAppAgentLayoutMode();
  // Remembers when the user minimizes from full-page mode so clicking the Halo
  // launcher reopens in full-page mode instead of dropping back to the sidebar.
  const reopenInFullPageRef = useRef(false);
  const setAgentLayoutMode = useCallback(
    (nextLayoutMode: InAppAgentLayoutMode) => {
      reopenInFullPageRef.current = false;
      setLayoutMode(nextLayoutMode);
    },
    [setLayoutMode],
  );
  // Key by conversation so another conversation cannot release its submit lock.
  const [submittingConversationId, setSubmittingConversationId] = useState<
    string | null
  >(null);
  const [unpersistedConversationIds, setUnpersistedConversationIds] = useState<
    ReadonlySet<string>
  >(() => new Set());
  // The mode picked before the first message; new conversations start in it.
  const [draftApprovalMode, setDraftApprovalMode] =
    useState<InAppAgentApprovalMode>("ask");
  // Auto mode for conversations whose first `startRun` has not landed yet.
  const autoModeConversationIdsRef = useRef(new Set<string>());
  const [loadingEventIds, setLoadingEventIds] = useState<ReadonlySet<string>>(
    () => new Set(),
  );
  const loadingEventIdsSetRef = useRef<CoalescedIdSet | null>(null);
  if (loadingEventIdsSetRef.current === null) {
    loadingEventIdsSetRef.current = new CoalescedIdSet((nextIds) => {
      setLoadingEventIds((currentIds) =>
        equalIdSets(currentIds, nextIds) ? currentIds : nextIds,
      );
    });
  }
  const [errorState, setErrorState] = useState<{
    conversationId: string | null;
    error: InAppAgentError;
  } | null>(null);
  const error =
    errorState &&
    (isInAppAgentRateLimited(errorState.error) ||
      errorState.conversationId === activeConversationId)
      ? errorState.error
      : null;
  const setError = useCallback(
    (
      action:
        | InAppAgentError
        | null
        | ((currentError: InAppAgentError | null) => InAppAgentError | null),
    ) => {
      setErrorState((currentState) => {
        const currentError =
          currentState &&
          (isInAppAgentRateLimited(currentState.error) ||
            currentState.conversationId === activeConversationId)
            ? currentState.error
            : null;
        const nextError =
          typeof action === "function" ? action(currentError) : action;

        return nextError
          ? {
              conversationId: activeConversationId,
              error: nextError,
            }
          : null;
      });
    },
    [activeConversationId],
  );
  const [composerDraft, setComposerDraft] =
    useState<InAppAgentComposerDraft | null>(null);
  const composerDraftIdRef = useRef(0);
  const backgroundSessionRef = useRef<BackgroundExecutionSession | null>(null);
  const [backgroundSession, setBackgroundSession] =
    useState<BackgroundExecutionSession | null>(null);
  const toolCallNamesRef = useRef(new Map<string, string>());
  const handledToolCallIdsRef = useRef(new Set<string>());
  const submitInFlightRef = useRef<string | null>(null);

  const conversationListQuery =
    api.inAppAgent.listConversations.useInfiniteQuery(
      { projectId },
      {
        // The server rejects the query while AI features are off.
        enabled: canUseAssistant && isConversationListVisible,
        getNextPageParam: (lastPage) => lastPage.nextCursor,
      },
    );
  const conversationQuery = api.inAppAgent.getConversation.useQuery(
    {
      projectId,
      conversationId: activeConversationId ?? "",
    },
    {
      // Provisional ids become fetchable after `startRun` acknowledges persistence.
      enabled:
        canUseAssistant &&
        isConversationSurfaceVisible &&
        Boolean(activeConversationId) &&
        !unpersistedConversationIds.has(activeConversationId ?? ""),
    },
  );
  const deleteConversationMutation =
    api.inAppAgent.deleteConversation.useMutation();
  const feedbackMutation = api.inAppAgent.submitFeedback.useMutation();
  const startRunMutation = api.inAppAgent.startRun.useMutation();
  const cancelRunMutation = api.inAppAgent.cancelRun.useMutation();
  const decideToolApprovalMutation =
    api.inAppAgent.decideToolApproval.useMutation();
  const setApprovalModeMutation = api.inAppAgent.setApprovalMode.useMutation({
    onSettled: (_data, _error, variables) =>
      utils.inAppAgent.getConversation.invalidate({
        projectId: variables.projectId,
        conversationId: variables.conversationId,
      }),
  });
  const isSelectedConversationNotFound =
    conversationQuery.error?.data?.code === "NOT_FOUND";
  const selectedConversationId = isSelectedConversationNotFound
    ? null
    : activeConversationId;
  const isSubmitting =
    submittingConversationId !== null &&
    submittingConversationId === selectedConversationId;
  const queueMessageMutation = api.inAppAgent.queueMessage.useMutation();
  const removeQueuedMessageMutation =
    api.inAppAgent.removeQueuedMessage.useMutation();

  const conversations = useMemo(
    () =>
      conversationListQuery.data?.pages.flatMap((page) => page.conversations) ??
      [],
    [conversationListQuery.data?.pages],
  );
  const hasMoreConversations = conversationListQuery.hasNextPage === true;
  const isLoadingMoreConversations = conversationListQuery.isFetchingNextPage;

  const bootstrapBackgroundView = useMemo<BackgroundExecutionView>(() => {
    if (
      conversationQuery.data?.conversation.id !== selectedConversationId ||
      !conversationQuery.data
    ) {
      return EMPTY_BACKGROUND_VIEW;
    }

    const latestRun = conversationQuery.data.latestRun;
    return {
      messages: conversationQuery.data.messages.filter(
        isAgentConversationMessage,
      ),
      displayState: deserializeInAppAgentDisplayState(
        conversationQuery.data.displayState,
      ),
      liveMessageRevision: 0,
      eventCursor: conversationQuery.data.eventCursor,
      currentRun: latestRun
        ? {
            id: latestRun.id,
            status: latestRun.status,
            errorCode: latestRun.errorCode,
            cancelRequested: latestRun.cancelRequested,
          }
        : null,
      pendingToolApprovals: conversationQuery.data.pendingToolApprovals.map(
        (approval) => ({ ...approval, status: "pending" as const }),
      ),
      cancelStatus: "idle",
      attachment: { status: "detached" },
    };
  }, [conversationQuery.data, selectedConversationId]);
  const activeBackgroundSession =
    backgroundSession?.conversationId === selectedConversationId
      ? backgroundSession
      : null;
  const backgroundExecutionView = useBackgroundExecutionView(
    activeBackgroundSession,
    bootstrapBackgroundView,
  );
  const currentBackgroundRun = backgroundExecutionView.currentRun;
  const isBackgroundRunning =
    backgroundExecutionView.attachment.status === "attaching" ||
    backgroundExecutionView.attachment.status === "attached" ||
    Boolean(
      currentBackgroundRun &&
      isActiveInAppAgentRunStatus(currentBackgroundRun.status),
    );
  const isRunning = isBackgroundRunning;
  const effectiveError =
    backgroundExecutionView.attachment.status === "error"
      ? getInAppAgentError(backgroundExecutionView.attachment.error)
      : error;
  const liveMessageVersion = backgroundExecutionView.liveMessageRevision;

  const {
    activityByConversationId,
    attentionCount,
    delivered,
    refetchActivity,
    markConversationHandled,
    markDelivered,
  } = useInAppAgentActivity({
    projectId,
    userId,
    // Polling a project the server will reject turns every page load and
    // window focus into a Forbidden toast.
    enabled: canUseAssistant,
    // Only what the user can actually see counts as looked at; a selected
    // conversation behind a closed window has not been read.
    visibleConversationId: isConversationSurfaceVisible
      ? selectedConversationId
      : null,
  });

  // What the window titles itself by. Three sources, because no single one
  // covers every way a conversation gets selected: the snapshot query is
  // authoritative and runs for the selected id whatever the list has loaded,
  // the recent list already holds the title when you pick one out of history,
  // and the activity poll is the only one warm when a background-run
  // notification opens a conversation the list has yet to fetch.
  const selectedConversationTitle =
    (conversationQuery.data?.conversation.id === selectedConversationId
      ? conversationQuery.data.conversation.title
      : null) ??
    conversations.find(
      (conversation) => conversation.id === selectedConversationId,
    )?.title ??
    (selectedConversationId
      ? activityByConversationId.get(selectedConversationId)?.title
      : null) ??
    null;

  const effectivePendingToolApprovals = useMemo(() => {
    return backgroundExecutionView.pendingToolApprovals.map(
      ({ runId, approvalRequest, status }): InAppAgentPendingToolApproval => ({
        id: approvalRequest.toolCallId,
        approvalRequest,
        status,
        runId,
      }),
    );
  }, [backgroundExecutionView.pendingToolApprovals]);
  /**
   * Messages and their display sidecar always come from the same source, so the
   * projection below can never fold live messages against persisted state (or
   * the reverse). `isSettled` marks a transcript the server has finished
   * writing, which is the only case where pruning is safe.
   *
   * A run paused on an approval needs no special case: `human-in-the-loop.ts`
   * emits the tool call's START and RESULT in one batch when the decision is
   * resolved, so a pending approval has no tool call yet and a resolved one is
   * never unpaired.
   */
  const currentSource = useMemo((): {
    messages: readonly AgUiMessage[];
    displayState: InAppAgentDisplayState;
    isSettled: boolean;
  } => {
    if (isSelectedConversationNotFound) {
      return {
        messages: EMPTY_MESSAGES,
        displayState: EMPTY_BACKGROUND_VIEW.displayState,
        isSettled: true,
      };
    }

    return {
      messages: backgroundExecutionView.messages,
      displayState: backgroundExecutionView.displayState,
      isSettled: !isBackgroundRunning,
    };
  }, [
    backgroundExecutionView.displayState,
    backgroundExecutionView.messages,
    isBackgroundRunning,
    isSelectedConversationNotFound,
  ]);
  // The worker starts a queued message as a run whose user message keeps the
  // queued id, so it leaves the list as soon as it streams in.
  const queuedMessages = useMemo(() => {
    const stored =
      conversationQuery.data?.conversation.id === selectedConversationId
        ? conversationQuery.data.queuedMessages
        : undefined;
    if (!stored || stored.length === 0) {
      return NO_QUEUED_MESSAGES;
    }
    const sentIds = new Set(
      currentSource.messages.map((message) => message.id),
    );
    return stored.filter((message) => !sentIds.has(message.id));
  }, [conversationQuery.data, currentSource.messages, selectedConversationId]);
  const messagesWithUiState = useMemo(() => {
    // Unpaired tool calls and empty assistant messages are pruned only once the
    // transcript is settled. A live seed must keep them: an in-flight tool call
    // needs to be present for its arriving result to attach to.
    const prunedMessages = currentSource.isSettled
      ? dropEmptyAssistantMessages(
          dropUnpairedAssistantToolCalls(currentSource.messages),
        )
      : currentSource.messages;
    const messagesWithRunId = attachActiveRunIdToAssistantMessages(
      prunedMessages,
      currentBackgroundRun?.id ?? null,
    );
    const messagesWithFeedback = mergeMessagesWithFeedback(
      messagesWithRunId,
      selectedConversationId
        ? feedbackByConversationId[selectedConversationId]
        : undefined,
    );
    const unresolvedActiveRunToolCallIds = new Set<string>();
    if (
      currentBackgroundRun &&
      isActiveInAppAgentRunStatus(currentBackgroundRun.status)
    ) {
      const resultToolCallIds = new Set(
        prunedMessages.flatMap((message) =>
          message.role === "tool" ? [message.toolCallId] : [],
        ),
      );
      for (const message of prunedMessages) {
        if (
          message.role !== "assistant" ||
          message.runId !== currentBackgroundRun.id
        ) {
          continue;
        }
        for (const toolCall of message.toolCalls ?? []) {
          if (!resultToolCallIds.has(toolCall.id)) {
            unresolvedActiveRunToolCallIds.add(toolCall.id);
          }
        }
      }
    }
    const displayMessages = projectInAppAgentMessagesForDisplay(
      messagesWithFeedback,
      currentSource.displayState,
    );

    return displayMessages.map((message) => {
      if (message.role === "reasoning") {
        return { ...message, isLoading: loadingEventIds.has(message.id) };
      }

      if (message.role !== "assistant") {
        return message;
      }

      return {
        ...message,
        isLoading:
          loadingEventIds.has(message.id) ||
          (message.feedbackMessageId
            ? loadingEventIds.has(message.feedbackMessageId)
            : false) ||
          (message.toolCalls?.some(
            (toolCall) =>
              loadingEventIds.has(toolCall.id) ||
              unresolvedActiveRunToolCallIds.has(toolCall.id),
          ) ??
            false),
      };
    });
  }, [
    currentBackgroundRun,
    feedbackByConversationId,
    currentSource,
    loadingEventIds,
    selectedConversationId,
  ]);
  const fetchNextConversationsPage = conversationListQuery.fetchNextPage;
  const loadMoreConversations = useCallback(() => {
    if (!hasMoreConversations || isLoadingMoreConversations) {
      return;
    }

    fetchNextConversationsPage().catch((error) => {
      const errorMessage = getAgentErrorMessage(error);
      showErrorToast(
        "Failed to load conversations",
        errorMessage,
        classifyTrpcToastError(error, "in_app_agent_conversations.load"),
      );
      console.error("Failed to load in-app agent conversations", error);
    });
  }, [
    fetchNextConversationsPage,
    hasMoreConversations,
    isLoadingMoreConversations,
  ]);
  const invalidateConversations = useCallback(() => {
    Promise.resolve(
      utils.inAppAgent.listConversations.invalidate({ projectId }),
    ).catch(() => undefined);
    Promise.resolve(refetchActivity()).catch(() => undefined);
  }, [projectId, refetchActivity, utils.inAppAgent.listConversations]);

  useEffect(() => {
    if (!conversationListQuery.error) {
      return;
    }

    const errorMessage = getAgentErrorMessage(conversationListQuery.error);
    showErrorToast(
      "Failed to load conversations",
      errorMessage,
      classifyTrpcToastError(
        conversationListQuery.error,
        "in_app_agent_conversations.load",
      ),
    );
    console.error("Failed to load in-app agent conversations", {
      error: conversationListQuery.error,
      projectId,
    });
  }, [conversationListQuery.error, projectId]);

  const isSelectedConversationHydrating =
    Boolean(selectedConversationId) &&
    conversationQuery.isLoading &&
    !conversationQuery.data;
  const updateLoadingEvent = useCallback(
    (eventId: string, isLoading: boolean) => {
      loadingEventIdsSetRef.current?.set(eventId, isLoading);
    },
    [],
  );
  const clearLoadingEvents = useCallback(() => {
    loadingEventIdsSetRef.current?.clear();
  }, []);
  // Release only the caller's lock; a newer conversation may own it.
  const releaseSubmitLock = useCallback((conversationId: string | null) => {
    if (
      conversationId !== null &&
      submitInFlightRef.current !== conversationId
    ) {
      return;
    }

    submitInFlightRef.current = null;
    setSubmittingConversationId(null);
  }, []);

  const resetAgent = useCallback(() => {
    const outgoingConversationId =
      backgroundSessionRef.current?.conversationId ?? null;
    if (outgoingConversationId) {
      releaseSubmitLock(outgoingConversationId);
    }
    backgroundSessionRef.current?.dispose();
    backgroundSessionRef.current = null;
    setBackgroundSession(null);
    toolCallNamesRef.current.clear();
    handledToolCallIdsRef.current.clear();
    clearLoadingEvents();
  }, [clearLoadingEvents, releaseSubmitLock]);

  useEffect(() => {
    return () => {
      resetAgent();
    };
  }, [resetAgent]);

  useEffect(() => {
    const loadingEventIdsSet = loadingEventIdsSetRef.current;
    loadingEventIdsSet?.resume();
    return () => {
      loadingEventIdsSet?.cancelPendingFlush();
    };
  }, []);

  // Sync stored selection and dispose the active SSE background session when URL navigation switches Halo chats.
  useEffect(() => {
    const routerEvents = router.events as typeof router.events | undefined;
    if (!routerEvents) {
      return;
    }

    const handleRouteChange = (url: string) => {
      const [rawPathname = ""] = url.split(/[?#]/);
      const pathname =
        router.basePath && rawPathname.startsWith(router.basePath)
          ? rawPathname.slice(router.basePath.length)
          : rawPathname;
      const match = /^\/project\/[^/]+\/halo(?:\/chats\/([^/]+))?\/?$/.exec(
        pathname,
      );
      if (!match) {
        return;
      }

      let nextConversationId: string | null = null;
      if (match[1]) {
        try {
          nextConversationId = decodeURIComponent(match[1]);
        } catch {
          nextConversationId = match[1];
        }
      }

      setSelectedConversationId(nextConversationId);

      const currentSession = backgroundSessionRef.current;
      if (
        currentSession &&
        nextConversationId !== currentSession.conversationId
      ) {
        resetAgent();
      }
    };

    if (typeof window !== "undefined") {
      handleRouteChange(window.location.pathname);
    }

    routerEvents.on("routeChangeComplete", handleRouteChange);
    return () => {
      routerEvents.off("routeChangeComplete", handleRouteChange);
    };
  }, [resetAgent, router.basePath, router.events, setSelectedConversationId]);

  const rateLimitRetryAt = error?.type === "rate_limit" ? error.retryAt : null;

  useEffect(() => {
    if (rateLimitRetryAt === null) {
      return;
    }

    const timeout = window.setTimeout(
      () => {
        setError((currentError) => {
          if (
            currentError?.type !== "rate_limit" ||
            currentError.retryAt !== rateLimitRetryAt
          ) {
            return currentError;
          }

          return null;
        });
      },
      Math.max(0, rateLimitRetryAt - Date.now()),
    );

    return () => {
      window.clearTimeout(timeout);
    };
  }, [rateLimitRetryAt, setError]);

  const sharedAgentSubscriber = useMemo(
    () =>
      ({
        onTextMessageStartEvent: ({ event }) => {
          updateLoadingEvent(event.messageId, true);
        },
        onTextMessageEndEvent: ({ event }) => {
          updateLoadingEvent(event.messageId, false);
        },
        onReasoningMessageStartEvent: ({ event }) => {
          updateLoadingEvent(event.messageId, true);
        },
        onReasoningMessageEndEvent: ({ event }) => {
          updateLoadingEvent(event.messageId, false);
        },
        onToolCallStartEvent: ({ event }) => {
          toolCallNamesRef.current.set(event.toolCallId, event.toolCallName);
          updateLoadingEvent(event.toolCallId, true);
        },
        onRunFinishedEvent: () => {
          clearLoadingEvents();
        },
        onToolCallResultEvent: ({ event }) => {
          // TOOL_CALL_END only finishes argument streaming.
          updateLoadingEvent(event.toolCallId, false);
          const toolCallId = String(event.toolCallId);
          const toolName = toolCallNamesRef.current.get(toolCallId);
          toolCallNamesRef.current.delete(toolCallId);
          if (toolName) {
            performToolSideEffectsForCompletedToolCalls({
              toolCalls: [
                {
                  toolCallId,
                  toolName,
                  toolError:
                    event.metadata?.[IN_APP_AGENT_TOOL_ERROR_METADATA_KEY],
                  toolResult: event.content,
                },
              ],
              handledToolCallIds: handledToolCallIdsRef.current,
              utils,
            }).catch((error: unknown) => {
              console.error(
                "Failed to invalidate tRPC routes after in-app agent tool call",
                { error, toolName },
              );
            });
          }
        },
        onRunErrorEvent: ({ event }) => {
          clearLoadingEvents();
          setError(getInAppAgentError(event));
        },
      }) satisfies AgentSubscriber,
    [clearLoadingEvents, setError, updateLoadingEvent, utils],
  );

  const getOrCreateBackgroundSession = useCallback(
    (conversationId: string, initialMessages: AgUiMessage[]) => {
      if (backgroundSessionRef.current?.conversationId === conversationId) {
        return backgroundSessionRef.current;
      }

      resetAgent();

      const initialCursor =
        conversationQuery.data?.conversation.id === conversationId
          ? conversationQuery.data.eventCursor
          : -1;
      const initialRun =
        conversationQuery.data?.conversation.id === conversationId &&
        conversationQuery.data.latestRun
          ? {
              id: conversationQuery.data.latestRun.id,
              status: conversationQuery.data.latestRun.status,
              errorCode: conversationQuery.data.latestRun.errorCode,
              cancelRequested: conversationQuery.data.latestRun.cancelRequested,
            }
          : null;

      const agent = new InAppAgentBackgroundClient({
        projectId,
        conversationId,
        threadId: conversationId,
        initialMessages,
        cursor: initialCursor,
        startRun: async (params) => {
          const started = await startRunMutation.mutateAsync({
            projectId,
            conversationId,
            message: params.message,
            context: [...params.context],
            approvalMode: autoModeConversationIdsRef.current.has(conversationId)
              ? "auto"
              : undefined,
          });
          autoModeConversationIdsRef.current.delete(conversationId);
          setUnpersistedConversationIds((current) => {
            if (!current.has(started.conversationId)) {
              return current;
            }

            const next = new Set(current);
            next.delete(started.conversationId);
            return next;
          });
          Promise.resolve(refetchActivity()).catch(() => undefined);
          return started;
        },
      });

      const nextBackgroundSession = new BackgroundExecutionSessionController({
        agent,
        subscriber: sharedAgentSubscriber,
        initialView: {
          messages: initialMessages,
          displayState: deserializeInAppAgentDisplayState(
            conversationQuery.data?.conversation.id === conversationId
              ? conversationQuery.data.displayState
              : undefined,
          ),
          eventCursor: initialCursor,
          currentRun: initialRun,
          pendingToolApprovals:
            conversationQuery.data?.conversation.id === conversationId
              ? conversationQuery.data.pendingToolApprovals.map((approval) => ({
                  ...approval,
                  status: "pending" as const,
                }))
              : [],
        },
        hydrate: async () => {
          const snapshot = await utils.inAppAgent.getConversation.fetch({
            projectId,
            conversationId,
          });

          return {
            messages: snapshot.messages.filter(isAgentConversationMessage),
            displayState: deserializeInAppAgentDisplayState(
              snapshot.displayState,
            ),
            eventCursor: snapshot.eventCursor,
            currentRun: snapshot.latestRun
              ? {
                  id: snapshot.latestRun.id,
                  status: snapshot.latestRun.status,
                  errorCode: snapshot.latestRun.errorCode,
                  cancelRequested: snapshot.latestRun.cancelRequested,
                }
              : null,
            pendingToolApprovals: snapshot.pendingToolApprovals.map(
              (approval) => ({ ...approval, status: "pending" as const }),
            ),
          } satisfies Omit<
            BackgroundExecutionView,
            "attachment" | "cancelStatus" | "liveMessageRevision"
          >;
        },
        cancelRun: (runId) =>
          cancelRunMutation.mutateAsync({
            projectId,
            conversationId,
            runId,
          }),
        decideApproval: (input) =>
          decideToolApprovalMutation.mutateAsync({
            projectId,
            conversationId,
            runId: input.runId,
            toolCallId: input.toolCallId,
            approved: input.approved,
            approvalScope: input.approvalScope,
            toolInputs: input.toolInputs,
          }),
        onHydratedSnapshot: ({ messages }) => {
          performToolSideEffectsForCompletedToolCalls({
            toolCalls: getCompletedToolCalls(messages),
            handledToolCallIds: handledToolCallIdsRef.current,
            utils,
          }).catch((error: unknown) => {
            console.error(
              "Failed to replay tRPC invalidations after hydrated in-app agent tool calls",
              error,
            );
          });
        },
        onSettled: () => {
          clearLoadingEvents();
          Promise.resolve(
            utils.inAppAgent.listConversations.invalidate({ projectId }),
          ).catch(() => undefined);
          Promise.resolve(
            utils.inAppAgent.getConversation.invalidate({
              projectId,
              conversationId,
            }),
          ).catch(() => undefined);
          Promise.resolve(refetchActivity()).catch(() => undefined);
          releaseSubmitLock(conversationId);
        },
      });
      backgroundSessionRef.current = nextBackgroundSession;
      setBackgroundSession(nextBackgroundSession);

      return nextBackgroundSession;
    },
    [
      cancelRunMutation,
      clearLoadingEvents,
      conversationQuery.data,
      decideToolApprovalMutation,
      projectId,
      refetchActivity,
      releaseSubmitLock,
      resetAgent,
      sharedAgentSubscriber,
      startRunMutation,
      utils,
    ],
  );

  const createRunContext = useCallback(
    () =>
      createInAppAgentScreenContext({
        currentUrl: window.location.href,
      }).concat(
        createInAppAgentUserContext({
          userName: session.data?.user?.name,
          timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
          languages:
            navigator.languages.length > 0
              ? Array.from(navigator.languages)
              : [navigator.language],
        }),
      ),
    [session.data?.user?.name],
  );

  const selectConversation = useCallback(
    (conversationId: string | null) => {
      setComposerDraft(null);
      if (conversationId === activeConversationId) {
        return;
      }

      setError((currentError) =>
        isInAppAgentRateLimited(currentError) ? currentError : null,
      );
      releaseSubmitLock(activeConversationId);
      resetAgent();

      setSelectedConversationId(conversationId);
      if (isHaloChatRoute) {
        setPendingRouteConversation(null);
        router
          .push(
            conversationId
              ? getHaloConversationPath(conversationId)
              : haloChatPath,
          )
          .catch(() => undefined);
      }

      if (conversationId && isConversationSurfaceVisible) {
        const entry = activityByConversationId.get(conversationId);
        if (entry?.needsAttention) {
          markConversationHandled(conversationId, entry.activityKey);
        }
      }
    },
    [
      activeConversationId,
      activityByConversationId,
      getHaloConversationPath,
      haloChatPath,
      isConversationSurfaceVisible,
      isHaloChatRoute,
      markConversationHandled,
      releaseSubmitLock,
      resetAgent,
      router,
      setError,
      setSelectedConversationId,
    ],
  );

  const deleteConversation = useCallback(
    async (conversationId: string) => {
      try {
        await deleteConversationMutation.mutateAsync({
          projectId,
          conversationId,
        });

        if (conversationId === selectedConversationId) {
          resetAgent();
          setSelectedConversationId(null);
          if (isHaloChatRoute) {
            setPendingRouteConversation(null);
            router.push(haloChatPath).catch(() => undefined);
          }
        }

        setFeedbackByConversationId((currentFeedback) => {
          if (!currentFeedback[conversationId]) {
            return currentFeedback;
          }

          const nextFeedback = { ...currentFeedback };
          delete nextFeedback[conversationId];
          return nextFeedback;
        });

        await Promise.all([
          utils.inAppAgent.listConversations.invalidate({ projectId }),
          utils.inAppAgent.getConversation.invalidate({
            projectId,
            conversationId,
          }),
        ]);
      } catch (error) {
        const errorMessage = getAgentErrorMessage(error);
        showErrorToast(
          "Failed to delete conversation",
          errorMessage,
          classifyTrpcToastError(error, "in_app_agent_conversation.delete"),
        );
        console.error("Failed to delete in-app agent conversation", error);
        throw error;
      }
    },
    [
      deleteConversationMutation,
      haloChatPath,
      isHaloChatRoute,
      projectId,
      resetAgent,
      router,
      selectedConversationId,
      setFeedbackByConversationId,
      setSelectedConversationId,
      utils.inAppAgent.getConversation,
      utils.inAppAgent.listConversations,
    ],
  );

  const submit = useCallback(
    async (content: string, options?: InAppAgentSubmitOptions) => {
      // A new conversation must not inherit the selected conversation's guards.
      const startsNewConversation =
        options?.newConversation === true || !selectedConversationId;
      const conversationId = startsNewConversation
        ? createInAppAgentConversationId()
        : selectedConversationId;
      const shouldRestorePersistedMessages =
        !startsNewConversation &&
        !unpersistedConversationIds.has(conversationId ?? "");

      if (
        !content ||
        !conversationId ||
        isInAppAgentRateLimited(error) ||
        submitInFlightRef.current === conversationId
      ) {
        return false;
      }

      if (
        !startsNewConversation &&
        (isRunning || isSelectedConversationHydrating)
      ) {
        return false;
      }

      submitInFlightRef.current = conversationId;
      setSubmittingConversationId(conversationId);
      setError(null);

      let startedRun = false;
      try {
        if (startsNewConversation) {
          setUnpersistedConversationIds((current) =>
            new Set(current).add(conversationId),
          );
          setSelectedConversationId(conversationId);
          if (isHaloChatRoute) {
            setPendingRouteConversation({
              conversationId,
              fromAsPath: router.asPath,
            });
          }
          if (draftApprovalMode === "auto") {
            autoModeConversationIdsRef.current.add(conversationId);
          }
        }

        const storedMessages =
          conversationQuery.data?.conversation.id === conversationId
            ? conversationQuery.data.messages
            : undefined;
        const initialMessages = shouldRestorePersistedMessages
          ? (storedMessages?.filter(isAgentConversationMessage) ?? [])
          : [];
        // TODO: Avoid hydrating the full history once the agent client can send
        // only the latest user turn; the server rebuilds history from persistence.
        const backgroundSession = getOrCreateBackgroundSession(
          conversationId,
          initialMessages,
        );
        const replacesApproval =
          backgroundSession.getSnapshot().pendingToolApprovals.length > 0;
        const execution = backgroundSession.run({
          message: content,
          context: createRunContext(),
        });
        if (!execution) {
          return false;
        }
        const entryPoint = options?.entryPoint ?? "chat";
        if (startsNewConversation) {
          capture("in_app_agent:new_chat_started", {
            entryPoint,
            // Whether starting here means running two conversations at once.
            hasOtherActiveRun: [...activityByConversationId.entries()].some(
              ([otherId, activity]) =>
                otherId !== conversationId &&
                (activity.state === "running" || activity.state === "approval"),
            ),
          });
          if (
            isHaloChatRoute ||
            (entryPoint === "home_composer" && canViewHaloSection)
          ) {
            if (entryPoint === "home_composer") {
              setOpen(false);
            }
            router
              .push(getHaloConversationPath(conversationId))
              .catch(() => undefined)
              .finally(() => {
                setPendingRouteConversation((current) =>
                  current?.conversationId === conversationId ? null : current,
                );
              });
          } else if (entryPoint === "home_composer") {
            setOpen(true);
            setAgentLayoutMode("full");
          }
        }
        capture("in_app_agent:new_chat_turn", { entryPoint });
        startedRun = true;
        setComposerDraft(null);
        clearLoadingEvents();
        execution.catch((error: unknown) => {
          const wasSent = error instanceof BackgroundExecutionConnectionError;
          if (
            replacesApproval &&
            !wasSent &&
            backgroundSessionRef.current === backgroundSession
          ) {
            composerDraftIdRef.current += 1;
            setComposerDraft({
              id: composerDraftIdRef.current,
              text: content,
              keepsTypedText: true,
            });
            // The approval was answered first, for example in another tab. The
            // toast says so, and the session already follows the resumed run.
            if (getTrpcErrorCode(error) === "CONFLICT") {
              return;
            }
          }
          if (backgroundSession.getSnapshot().attachment.status !== "error") {
            setError(getInAppAgentError(error));
          }
        });
        return true;
      } catch (error) {
        setError(getInAppAgentError(error));
        return false;
      } finally {
        if (!startedRun) {
          setPendingRouteConversation((current) =>
            current?.conversationId === conversationId ? null : current,
          );
          releaseSubmitLock(conversationId);
        }
      }
    },
    [
      activityByConversationId,
      canViewHaloSection,
      conversationQuery.data,
      capture,
      clearLoadingEvents,
      error,
      createRunContext,
      draftApprovalMode,
      getHaloConversationPath,
      getOrCreateBackgroundSession,
      isHaloChatRoute,
      isSelectedConversationHydrating,
      isRunning,
      releaseSubmitLock,
      router,
      selectedConversationId,
      setAgentLayoutMode,
      setError,
      setOpen,
      setSelectedConversationId,
      unpersistedConversationIds,
    ],
  );

  const invalidateSelectedConversation = useCallback(
    (conversationId: string) =>
      Promise.resolve(
        utils.inAppAgent.getConversation.invalidate({
          projectId,
          conversationId,
        }),
      ).catch(() => undefined),
    [projectId, utils],
  );

  const queueMessage = useCallback(
    async (content: string) => {
      if (!selectedConversationId) {
        return false;
      }

      // The reply may still be animating in after its run settled; there is
      // no turn end left to wait for, so send now.
      if (!isRunning && !isSubmitting) {
        return submit(content);
      }

      try {
        const { queued } = await queueMessageMutation.mutateAsync({
          projectId,
          conversationId: selectedConversationId,
          message: content,
          context: [...createRunContext()],
        });
        if (!queued) {
          // The run settled before the message reached the server.
          return await submit(content);
        }
        await invalidateSelectedConversation(selectedConversationId);
        return true;
      } catch {
        return false;
      }
    },
    [
      createRunContext,
      invalidateSelectedConversation,
      isRunning,
      isSubmitting,
      projectId,
      queueMessageMutation,
      selectedConversationId,
      submit,
    ],
  );

  const removeQueuedMessage = useCallback(
    (messageId: string) => {
      if (!selectedConversationId) {
        return;
      }
      const conversationId = selectedConversationId;
      removeQueuedMessageMutation
        .mutateAsync({ projectId, conversationId, messageId })
        .then(() => invalidateSelectedConversation(conversationId))
        .catch(() => undefined);
    },
    [
      invalidateSelectedConversation,
      projectId,
      removeQueuedMessageMutation,
      selectedConversationId,
    ],
  );

  const submitFeedback = useCallback(
    async (params: {
      messageId: string;
      runId: string;
      value: InAppAgentMessageFeedbackValue | null;
      comment?: string | null;
    }) => {
      if (!selectedConversationId) {
        return;
      }

      try {
        const result = await feedbackMutation.mutateAsync({
          projectId,
          conversationId: selectedConversationId,
          messageId: params.messageId,
          runId: params.runId,
          value: params.value,
          comment: params.comment ?? null,
        });

        setFeedbackByConversationId((currentFeedback) => {
          const nextFeedback = { ...currentFeedback };
          const conversationFeedback = {
            ...(nextFeedback[selectedConversationId] ?? {}),
          };

          if (result.feedback) {
            conversationFeedback[params.messageId] = result.feedback;
          } else {
            delete conversationFeedback[params.messageId];
          }

          if (Object.keys(conversationFeedback).length > 0) {
            nextFeedback[selectedConversationId] = conversationFeedback;
          } else {
            delete nextFeedback[selectedConversationId];
          }

          return nextFeedback;
        });
      } catch (error) {
        const errorMessage = getAgentErrorMessage(error);
        showErrorToast(
          "Failed to save feedback",
          errorMessage,
          classifyTrpcToastError(error, "in_app_agent_feedback.save"),
        );
        console.error("Failed to save in-app agent feedback", error);
        throw error;
      }
    },
    [
      feedbackMutation,
      projectId,
      selectedConversationId,
      setFeedbackByConversationId,
    ],
  );

  // Hydrate transcript and cursor from one snapshot before observing its tail.
  const attachToConversation = useCallback(
    async (conversationId: string) => {
      const initialMessages =
        conversationQuery.data?.conversation.id === conversationId
          ? conversationQuery.data.messages.filter(isAgentConversationMessage)
          : [];
      await getOrCreateBackgroundSession(
        conversationId,
        initialMessages,
      ).hydrateAndAttach();
    },
    [conversationQuery.data, getOrCreateBackgroundSession],
  );
  const attachToConversationRef = useRef(attachToConversation);
  attachToConversationRef.current = attachToConversation;

  const hydratedActiveRunId =
    isConversationSurfaceVisible &&
    conversationQuery.data?.conversation.id === selectedConversationId &&
    conversationQuery.data.latestRun &&
    isActiveInAppAgentRunStatus(conversationQuery.data.latestRun.status)
      ? conversationQuery.data.latestRun.id
      : null;

  // Reattach after refresh once the persisted active run is known.
  useEffect(() => {
    if (!hydratedActiveRunId || !selectedConversationId) {
      return;
    }

    attachToConversationRef
      .current(selectedConversationId)
      .catch(() => undefined);

    return () => {
      backgroundSessionRef.current?.detach();
    };
  }, [hydratedActiveRunId, selectedConversationId]);

  const setAgentOpen = useCallback<Dispatch<SetStateAction<boolean>>>(
    (action) => {
      const nextOpen = evaluateSetStateAction(action, open);

      if (!nextOpen) {
        if (open) {
          reopenInFullPageRef.current = layoutMode === "full";
        }
        leaveFullPage();
        setComposerDraft(null);

        backgroundSessionRef.current?.detach();
        releaseSubmitLock(selectedConversationId);
      }

      if (nextOpen) {
        if (!open && reopenInFullPageRef.current && !isHaloChatRoute) {
          reopenInFullPageRef.current = false;
          setLayoutMode("full");
        }

        if (selectedConversationId) {
          attachToConversation(selectedConversationId).catch(() => undefined);
        }
      }

      setOpen(nextOpen);
    },
    [
      attachToConversation,
      isHaloChatRoute,
      layoutMode,
      leaveFullPage,
      open,
      releaseSubmitLock,
      selectedConversationId,
      setLayoutMode,
      setOpen,
    ],
  );

  const isAiFeaturesOff = Boolean(
    organization && !organization.aiFeaturesEnabled,
  );

  const openAssistant = useCallback(
    (source: InAppAgentEntryPoint) => {
      capture("in_app_agent:entry_point_click", { source });

      if (isAiFeaturesOff) {
        openEnableDialogRef.current?.(source);
        return false;
      }

      if (isHaloChatRoute) {
        selectConversation(null);
        composerDraftIdRef.current += 1;
        setComposerDraft({
          id: composerDraftIdRef.current,
          text: "",
        });
        return true;
      }

      setAgentOpen(true);
      return true;
    },
    [
      capture,
      isAiFeaturesOff,
      isHaloChatRoute,
      selectConversation,
      setAgentOpen,
    ],
  );

  const prefillAssistant = useCallback(
    (prompt: string, source: InAppAgentEntryPoint) => {
      if (!openAssistant(source)) {
        return false;
      }

      selectConversation(null);
      composerDraftIdRef.current += 1;
      setComposerDraft({
        id: composerDraftIdRef.current,
        text: prompt,
      });
      return true;
    },
    [openAssistant, selectConversation],
  );

  const isCancellingRun = Boolean(
    backgroundExecutionView.cancelStatus === "submitting" ||
    (currentBackgroundRun &&
      isCancellableBackgroundRun(currentBackgroundRun.status) &&
      currentBackgroundRun.cancelRequested),
  );

  const cancelRun = useCallback(() => {
    const run = currentBackgroundRun;

    if (
      !selectedConversationId ||
      !run ||
      !isCancellableBackgroundRun(run.status) ||
      run.cancelRequested
    ) {
      return;
    }

    const initialMessages =
      conversationQuery.data?.conversation.id === selectedConversationId
        ? conversationQuery.data.messages.filter(isAgentConversationMessage)
        : [];
    const backgroundSession = getOrCreateBackgroundSession(
      selectedConversationId,
      initialMessages,
    );

    backgroundSession.cancel().catch((error: unknown) => {
      showErrorToast(
        "Failed to stop the run",
        getAgentErrorMessage(error),
        classifyTrpcToastError(error, "in_app_agent_run.stop"),
      );
    });
  }, [
    conversationQuery.data,
    currentBackgroundRun,
    getOrCreateBackgroundSession,
    selectedConversationId,
  ]);

  const decideBackgroundToolApproval = useCallback(
    async (params: {
      approval: InAppAgentPendingToolApproval;
      approved: boolean;
      approvalScope: InAppAgentApprovalScope;
      toolInputs?: InAppAgentToolInputs;
      conversationId: string;
    }) => {
      const runId =
        params.approval.runId ?? params.approval.approvalRequest.runId;

      setError(null);

      try {
        const initialMessages =
          conversationQuery.data?.conversation.id === params.conversationId
            ? conversationQuery.data.messages.filter(isAgentConversationMessage)
            : [];
        const backgroundSession = getOrCreateBackgroundSession(
          params.conversationId,
          initialMessages,
        );

        return await backgroundSession.decide({
          runId,
          toolCallId: params.approval.approvalRequest.toolCallId,
          approved: params.approved,
          approvalScope: params.approvalScope,
          toolInputs: params.toolInputs,
        });
      } catch (error) {
        if (getTrpcErrorCode(error) === "CONFLICT") {
          // Already answered or replaced, for example in another tab. Load the
          // conversation so its buttons do not stay behind. One that is no
          // longer selected loads again when the user returns to it.
          const currentSession = backgroundSessionRef.current;
          if (currentSession?.conversationId === params.conversationId) {
            currentSession.hydrateAndAttach().catch(() => undefined);
          }
          return false;
        }
        setError(getInAppAgentError(error));
        return false;
      }
    },
    [conversationQuery.data, getOrCreateBackgroundSession, setError],
  );

  const resumeToolApproval = useCallback(
    async (
      approvalId: string,
      approved: boolean,
      approvalScope: InAppAgentApprovalScope = "once",
      toolInputs?: InAppAgentToolInputs,
    ) => {
      const approval = effectivePendingToolApprovals.find(
        (approval) => approval.id === approvalId,
      );

      if (
        !approval ||
        !selectedConversationId ||
        isRunning ||
        isInAppAgentRateLimited(error)
      ) {
        return;
      }

      const decisionAccepted = await decideBackgroundToolApproval({
        approval,
        approved,
        approvalScope,
        toolInputs,
        conversationId: selectedConversationId,
      });
      if (decisionAccepted) {
        capture("in_app_agent:tool_approval_decided", {
          isApproved: approved,
          toolName: approval.approvalRequest.toolName,
          approvalScope,
        });
      }
    },
    [
      capture,
      decideBackgroundToolApproval,
      effectivePendingToolApprovals,
      error,
      isRunning,
      selectedConversationId,
    ],
  );

  const execution = useMemo<InAppAiAgentExecution>(
    () => ({
      run: currentBackgroundRun,
      isCancelling: isCancellingRun,
      cancel: cancelRun,
    }),
    [cancelRun, currentBackgroundRun, isCancellingRun],
  );

  /** Only outcomes and questions surface as cards; a run in progress is not news. */
  const activityNotifications = useMemo(
    () =>
      getInAppAgentPendingNotificationCards({
        activityByConversationId,
        delivered,
      }),
    [activityByConversationId, delivered],
  );

  const openConversationFromActivity = useCallback(
    (conversationId: string) => {
      const state = activityByConversationId.get(conversationId)?.state;

      capture("in_app_agent:activity_opened", {
        source: "notification",
        activityType: state ?? "unknown",
      });
      if (!isHaloChatRoute) {
        setAgentOpen(true);
      }
      selectConversation(conversationId);
    },
    [
      activityByConversationId,
      capture,
      isHaloChatRoute,
      selectConversation,
      setAgentOpen,
    ],
  );

  const approveToolCall = useCallback(
    (approvalId: string) => resumeToolApproval(approvalId, true),
    [resumeToolApproval],
  );

  // A new chat, or one whose first message is still being saved, shows the
  // draft mode; a saved one shows its stored mode, or the requested one while
  // a switch is saving.
  const isDraftConversation =
    !selectedConversationId ||
    unpersistedConversationIds.has(selectedConversationId);
  const isSavingApprovalMode =
    setApprovalModeMutation.isPending &&
    setApprovalModeMutation.variables.conversationId === selectedConversationId;
  const storedApprovalMode =
    conversationQuery.data?.conversation.id === selectedConversationId
      ? conversationQuery.data.conversation.approvalMode
      : undefined;
  const savedApprovalMode =
    storedApprovalMode && isSavingApprovalMode
      ? setApprovalModeMutation.variables.approvalMode
      : storedApprovalMode;
  const approvalMode = isDraftConversation
    ? draftApprovalMode
    : savedApprovalMode;

  const { mutate: mutateApprovalMode } = setApprovalModeMutation;
  const setApprovalMode = useCallback(
    (mode: InAppAgentApprovalMode) => {
      if (isDraftConversation || !selectedConversationId) {
        setDraftApprovalMode(mode);
        return;
      }
      mutateApprovalMode({
        projectId,
        conversationId: selectedConversationId,
        approvalMode: mode,
      });
    },
    [
      isDraftConversation,
      mutateApprovalMode,
      projectId,
      selectedConversationId,
    ],
  );

  const approveWithAutoMode = useCallback(
    async (approvalId: string) => {
      await resumeToolApproval(approvalId, true, "auto");
      if (selectedConversationId) {
        await utils.inAppAgent.getConversation.invalidate({
          projectId,
          conversationId: selectedConversationId,
        });
      }
    },
    [projectId, resumeToolApproval, selectedConversationId, utils],
  );

  const answerQuestionnaire = useCallback(
    (approvalId: string, answers: InAppAgentQuestionnaireAnswers) =>
      resumeToolApproval(approvalId, true, "once", {
        [IN_APP_AGENT_QUESTIONNAIRE_TOOL_NAME]: { answers },
      }),
    [resumeToolApproval],
  );

  const rejectToolCall = useCallback(
    (approvalId: string) => resumeToolApproval(approvalId, false),
    [resumeToolApproval],
  );

  const value = useMemo<InAppAiAgentContextType>(
    () => ({
      isAvailable: true,
      open,
      setOpen: setAgentOpen,
      openAssistant,
      prefillAssistant,
      composerDraft,
      isAiFeaturesOff,
      layoutMode,
      setLayoutMode: setAgentLayoutMode,
      isRunning,
      isSubmitting,
      pendingToolApprovals: isSelectedConversationNotFound
        ? []
        : effectivePendingToolApprovals,
      isSelectedConversationHydrating,
      isSelectedConversationNotFound,
      isSelectedConversationPersisted:
        Boolean(selectedConversationId) &&
        !unpersistedConversationIds.has(selectedConversationId ?? ""),
      execution,
      error: effectiveError,
      messages: messagesWithUiState,
      liveMessageVersion,
      conversations,
      isLoadingConversations: conversationListQuery.isLoading,
      hasMoreConversations,
      isLoadingMoreConversations,
      activityByConversationId,
      attentionCount,
      selectedConversationId: selectedConversationId ?? undefined,
      selectedConversationTitle,
      loadMoreConversations,
      invalidateConversations,
      selectConversation,
      deleteConversation,
      submit,
      queuedMessages,
      queueMessage,
      removeQueuedMessage,
      approveToolCall,
      approvalMode,
      setApprovalMode,
      approveWithAutoMode,
      answerQuestionnaire,
      rejectToolCall,
      submitFeedback,
    }),
    [
      activityByConversationId,
      approveToolCall,
      answerQuestionnaire,
      attentionCount,
      approvalMode,
      setApprovalMode,
      approveWithAutoMode,
      layoutMode,
      setAgentLayoutMode,
      conversations,
      conversationListQuery.isLoading,
      effectiveError,
      hasMoreConversations,
      isLoadingMoreConversations,
      isRunning,
      isSelectedConversationHydrating,
      selectedConversationTitle,
      isSubmitting,
      isSelectedConversationNotFound,
      deleteConversation,
      loadMoreConversations,
      liveMessageVersion,
      messagesWithUiState,
      open,
      openAssistant,
      prefillAssistant,
      composerDraft,
      isAiFeaturesOff,
      execution,
      effectivePendingToolApprovals,
      rejectToolCall,
      setAgentOpen,
      invalidateConversations,
      selectConversation,
      selectedConversationId,
      submit,
      queuedMessages,
      queueMessage,
      removeQueuedMessage,
      submitFeedback,
      unpersistedConversationIds,
    ],
  );

  return (
    <InAppAiAgentAvailabilityContext.Provider value>
      <InAppAiAgentContext.Provider value={value}>
        {children}
        {/* Rendered here, not from the window host, which unmounts when the
            assistant is closed — exactly when a notification matters most. */}
        <InAppAgentActivityNotifications
          notifications={activityNotifications}
          onDelivered={markDelivered}
          onOpenConversation={openConversationFromActivity}
        />
        <EnableAiFeaturesDialogController
          organizationId={organization?.id}
          onEnabled={() => {
            if (!isHaloChatRoute) {
              setAgentOpen(true);
            }
          }}
        >
          {({ openDialog }) => {
            openEnableDialogRef.current = openDialog;
            return null;
          }}
        </EnableAiFeaturesDialogController>
      </InAppAiAgentContext.Provider>
    </InAppAiAgentAvailabilityContext.Provider>
  );
}

function isAgentConversationMessage(message: unknown): message is AgUiMessage {
  const result = AgUiMessageSchema.safeParse(message);

  return result.success;
}

function mergeMessagesWithFeedback(
  messages: readonly AgUiMessage[],
  feedbackByMessageId: Record<string, InAppAgentMessageFeedback> | undefined,
): readonly InAppAgentUiMessage[] {
  if (!feedbackByMessageId || Object.keys(feedbackByMessageId).length === 0) {
    return messages;
  }

  return messages.map((message) => {
    if (message.role !== "assistant") {
      return message;
    }

    const feedback = feedbackByMessageId[message.id];
    if (!feedback) {
      return message;
    }

    return { ...message, feedback };
  });
}

function attachActiveRunIdToAssistantMessages(
  messages: readonly AgUiMessage[],
  runId: string | null,
): readonly AgUiMessage[] {
  if (!runId) {
    return messages;
  }

  return messages.map((message) => {
    if (message.role !== "assistant" || message.runId) {
      return message;
    }

    return { ...message, runId };
  });
}

function getAgentErrorMessage(error: unknown): string {
  if (error && typeof error === "object") {
    const payload = "payload" in error ? error.payload : undefined;

    if (
      payload &&
      typeof payload === "object" &&
      "error" in payload &&
      typeof payload.error === "string"
    ) {
      return payload.error;
    }

    if ("message" in error && typeof error.message === "string") {
      return error.message;
    }
  }

  return "Halo request failed. Please try again.";
}

export function useInAppAiAgent() {
  const ctx = useContext(InAppAiAgentContext);
  if (!ctx) {
    return NOOP_CONTEXT;
  }
  return ctx;
}

/** Whether a run would be admitted for this project. Client mirror of
 * assertInAppAgentAvailable: instance switch, entitlement, and org AI
 * Features. Use this for polling and other paths that must not hit the
 * server when org AI Features is off. More restrictive than
 * useIsInAppAgentLauncherVisible. */
function useCanUseInAppAgent() {
  const hasInAppAgentEntitlement = useHasEntitlement("in-app-agent");
  const { organization } = useQueryProjectOrOrganization();
  const session = useSession();
  const instanceEnabled = session.data?.environment.inAppAgentEnabled ?? false;

  return (
    instanceEnabled &&
    hasInAppAgentEntitlement &&
    Boolean(organization?.aiFeaturesEnabled)
  );
}

/** Whether to show Assistant entry points (nav launcher, v4/eval CTAs).
 * Looser than useCanUseInAppAgent: with org AI Features off they still
 * show, and clicking opens the dialog that turns it on. Hidden entirely
 * when the instance-wide switch is off. The home Ask box stays hidden until
 * AI Features is on; new dashboard and add widget show their prompt
 * disabled. */
export function useIsInAppAgentLauncherVisible() {
  const isAvailable = useContext(InAppAiAgentAvailabilityContext);
  const hasInAppAgentEntitlement = useHasEntitlement("in-app-agent");
  const { organization } = useQueryProjectOrOrganization();
  const session = useSession();
  const instanceEnabled = session.data?.environment.inAppAgentEnabled ?? false;

  return (
    instanceEnabled &&
    isAvailable &&
    hasInAppAgentEntitlement &&
    Boolean(organization)
  );
}
