import { ConnectedSessionDetailHeader } from "./components/ConnectedSessionDetailHeader/ConnectedSessionDetailHeader";
import { getSessionHeaderMetrics } from "@/src/features/sessions/fns/getSessionHeaderMetrics";
import { useSessionViewSelection } from "@/src/features/sessions/hooks/useSessionViewSelection";
/* eslint-disable no-nested-ternary, @repo/component-file-structure, @typescript-eslint/no-use-before-define */
/* eslint-disable @repo/no-style-props */
import { ErrorPage } from "@/src/components/ErrorPage";
import { IOPreview } from "@/src/features/traces/components/IOPreview/IOPreview";
import { JsonSkeleton } from "@/src/components/ui/CodeJsonViewer";
import { DetailPageNav } from "@/src/features/navigate-detail-pages/DetailPageNav";
import {
  useDetailPageLists,
  type TraceDetailPageListEntry,
} from "@/src/features/navigate-detail-pages/DetailPageListsProvider";
import {
  api,
  shouldRetryResourceQuery,
  type RouterOutputs,
} from "@/src/utils/api";
import { getNumberFromMap } from "@/src/utils/map-utils";
import { useRouter } from "next/router";
import React, {
  useEffect,
  useState,
  useCallback,
  useRef,
  useMemo,
} from "react";
import { useVirtualizer } from "@tanstack/react-virtual";

import { getCommentDrawerInitialStateFromUrl } from "@/src/features/comments/CommentDrawerController";
import { useSession } from "next-auth/react";
import { Download, MoreVertical, Webhook } from "@langfuse/icons";
import { usePostHogClientCapture } from "@/src/features/posthog-analytics/usePostHogClientCapture";
import Page from "@/src/components/layouts/Page";
import {
  type SessionViewInputSchema,
  assertUnreachable,
  sessionTraceFilterSchema,
} from "@langfuse/shared";
import { useWebCalloutAction } from "@/src/features/web-callouts/components/useWebCalloutAction";
import { TablePeekViewTraceDetail } from "@/src/components/table/peek/TablePeekViewTraceDetail";
import { usePeekNavigation } from "@/src/components/table/peek/hooks/usePeekNavigation";
import { LazyTraceRow } from "@/src/features/sessions/LazyTraceRow";
import { useParsedTrace } from "@/src/hooks/useParsedTrace";
import useLocalStorage from "@/src/components/useLocalStorage";
import { downloadSessionAsJson } from "@/src/features/sessions/actions/downloadSessionAsJson";
import { SessionDetailStoreProvider } from "@/src/features/sessions/SessionDetailStoreProvider";
import { SessionVirtualizedRow } from "@/src/features/sessions/SessionVirtualizedRow";
import { createSessionDetailStore } from "@/src/features/sessions/sessionDetailStore";
import {
  ModernSession,
  type SessionWorkspaceNavigation,
} from "@/src/features/sessions/ModernSession";
import { ConnectedModernSessionBodyTimeline } from "@/src/features/sessions/components/ConnectedModernSessionBodyTimeline/ConnectedModernSessionBodyTimeline";
import { ModernSessionSaveViewDialogContent } from "@/src/features/sessions/ModernSessionSaveViewDialogContent";
import { ConnectedSessionManageViewsDialog } from "@/src/features/sessions/SessionManageViewsDialog/ConnectedSessionManageViewsDialog";
import { SessionDuplicateViewDialog } from "@/src/features/sessions/SessionDuplicateViewDialog/SessionDuplicateViewDialog";
import { SessionDeleteViewDialog } from "@/src/features/sessions/SessionDeleteViewDialog/SessionDeleteViewDialog";
import { useHasProjectAccess } from "@/src/features/rbac/utils/checkProjectAccess";
import { ConnectedSessionCustomizationDialog } from "@/src/features/sessions/SessionCustomizationDialog/ConnectedSessionCustomizationDialog";
import {
  type OpenPublicShareDialog,
  PublicShareDialogController,
} from "@/src/features/sharing/components/PublicShareDialogController";
import { DialogController } from "@/src/components/design-system/DialogController/DialogController";
import { Dialog } from "@/src/components/design-system/Dialog/Dialog";
import { useSessionHeaderMenuItems } from "@/src/features/sessions/useSessionHeaderMenuItems";
import {
  TraceReviewPanelProvider,
  useTraceReviewPanelOptional,
} from "@/src/features/traces/contexts/TraceReviewPanelProvider";
import { SessionReviewWorkspace } from "@/src/features/sessions/SessionReviewWorkspace";
import {
  areDetailPageListsEqual,
  asCommentCounts,
  type EventSession,
  type EventSessionTrace,
  type LegacySessionTrace,
} from "@/src/features/sessions/sessionDetailPageTypes";
import { type z } from "zod";

type SessionViewInput = z.infer<typeof SessionViewInputSchema>;

// some projects have thousands of users in a session, paginate to avoid rendering all at once
// Keep this near TanStack's default to avoid waking too many lazy row loaders.
const SESSION_VIRTUALIZER_OVERSCAN = 5;

export const SessionPage: React.FC<{
  sessionId: string;
  projectId: string;
}> = (props) => (
  <PublicShareDialogController kind="session">
    {({ openShareDialog }) => (
      <LoadedSessionPage {...props} openShareDialog={openShareDialog} />
    )}
  </PublicShareDialogController>
);

const LoadedSessionPage: React.FC<{
  sessionId: string;
  projectId: string;
  openShareDialog: OpenPublicShareDialog;
}> = ({ sessionId, projectId, openShareDialog }) => {
  const router = useRouter();
  const { setDetailPageList, detailPagelists } = useDetailPageLists();
  const userSession = useSession();
  const capture = usePostHogClientCapture();
  const utils = api.useUtils();
  const parentRef = useRef<HTMLDivElement>(null);
  const session = api.sessions.byIdWithScores.useQuery(
    {
      sessionId,
      projectId: projectId,
    },
    {
      enabled: Boolean(projectId) && Boolean(sessionId),
      retry: shouldRetryResourceQuery,
    },
  );
  const webCalloutAction = useWebCalloutAction(
    {
      projectId,
      traceId: null,
      observationId: null,
      sessionId,
    },
    Boolean(session.data),
  );
  const sessionMenuItems = useSessionHeaderMenuItems({
    projectId,
    sessionId,
    isPublic: session.data?.public ?? false,
    openShareDialog,
  });

  const [showCorrections, setShowCorrections] = useLocalStorage(
    "showCorrections",
    false,
  );
  const [sessionDetailStore] = useState(() =>
    createSessionDetailStore({
      initialSessionId: sessionId,
      initialShowCorrections: showCorrections,
    }),
  );

  useEffect(() => {
    sessionDetailStore.getState().actions.resetForSession(sessionId);
  }, [sessionDetailStore, sessionId]);

  useEffect(() => {
    sessionDetailStore.getState().actions.setShowCorrections(showCorrections);
  }, [sessionDetailStore, showCorrections]);

  const setShowCorrectionsForSession = useCallback(
    (nextShowCorrections: boolean) => {
      setShowCorrections(nextShowCorrections);
      sessionDetailStore
        .getState()
        .actions.setShowCorrections(nextShowCorrections);
    },
    [sessionDetailStore, setShowCorrections],
  );

  const sessionComments = api.comments.getByObjectId.useQuery(
    {
      projectId,
      objectId: sessionId,
      objectType: "SESSION",
    },
    { enabled: Boolean(projectId) && Boolean(sessionId) },
  );

  const onDownloadSessionAsJson = useCallback(async () => {
    await downloadSessionAsJson({
      capture,
      fetchTraceComments: utils.comments.getTraceCommentsBySessionId.fetch,
      projectId,
      refetchSessionComments: sessionComments.refetch,
      session: session.data,
      sessionId,
    });
  }, [session.data, sessionId, projectId, capture, sessionComments, utils]);

  const peekNavigationConfig = React.useMemo(
    () => ({
      expandConfig: {
        basePath: `/project/${projectId}/traces`,
        pathParam: "traceId",
        reader: "trace" as const,
      },
      // traceId: not written here, but cleared so a v4-dialect shared URL
      // cannot pin the trace peek (LFE-11041).
      queryParams: ["observation", "display", "timestamp", "traceId"],
      tableName: "sessions",
      isV4: false,
      extractParamsValuesFromRow: (row: {
        timestamp: Date;
        observationId?: string;
      }) => ({
        timestamp: row.timestamp.toISOString(),
        ...(row.observationId ? { observation: row.observationId } : {}),
      }),
    }),
    [projectId],
  );
  const { openPeek, closePeek, resolveDetailNavigationPath, expandPeek } =
    usePeekNavigation(peekNavigationConfig);

  useEffect(() => {
    if (!session.isSuccess) return;
    const nextList = session.data.traces.map((t: LegacySessionTrace) => ({
      id: t.id,
      params: { timestamp: t.timestamp.toISOString() },
    }));
    if (areDetailPageListsEqual(detailPagelists.traces, nextList)) return;
    setDetailPageList("traces", nextList);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session.isSuccess, session.data, detailPagelists.traces]);

  const sessionCommentCounts = api.comments.getCountByObjectId.useQuery(
    {
      projectId,
      objectId: sessionId,
      objectType: "SESSION",
    },
    { enabled: session.isSuccess && userSession.status === "authenticated" },
  );

  const traceCommentCounts =
    api.comments.getTraceCommentCountsBySessionId.useQuery(
      {
        projectId,
        sessionId,
      },
      { enabled: session.isSuccess && userSession.status === "authenticated" },
    );

  const virtualizer = useVirtualizer({
    count: session.data?.traces.length ?? 0,
    getScrollElement: () => parentRef.current,
    estimateSize: () => 300,
    overscan: SESSION_VIRTUALIZER_OVERSCAN,
    getItemKey: (index) => session.data?.traces[index]?.id ?? index,
  });
  const virtualItems = virtualizer.getVirtualItems();

  if (session.error?.data?.code === "UNAUTHORIZED")
    return <ErrorPage message="You do not have access to this session." />;

  if (session.error?.data?.code === "NOT_FOUND")
    return (
      <ErrorPage
        title="Session not found"
        message="The session is either still being processed or has been deleted."
        additionalButton={{
          label: "Retry",
          onClick: () => window.location.reload(),
        }}
      />
    );

  return (
    <SessionDetailStoreProvider store={sessionDetailStore}>
      <TraceReviewPanelProvider
        key={`${projectId}:${sessionId}`}
        projectId={projectId}
        initialComments={
          router.query.peek
            ? undefined
            : getCommentDrawerInitialStateFromUrl(router.query)
        }
      >
        <Page
          headerProps={{
            title: sessionId,
            hideTitleRow: true,
            breadcrumb: [
              { name: "Sessions", href: `/project/${projectId}/sessions` },
            ],
          }}
        >
          <ConnectedSessionDetailHeader
            projectId={projectId}
            sessionId={sessionId}
            isV4={false}
            commentCount={
              getNumberFromMap(sessionCommentCounts.data, sessionId) ?? 0
            }
            annotation={{
              scoreTarget: { type: "session", sessionId },
              scores: session.data?.scores ?? [],
              analyticsData: {
                type: "session",
                source: "SessionDetail",
                isV4: false,
              },
              scoreMetadata: {
                projectId,
                environment: session.data?.environment,
              },
            }}
            isLoading={session.isLoading}
            metrics={
              session.data
                ? getSessionHeaderMetrics({
                    projectId,
                    countTraces: session.data.traces.length,
                    totalCost: session.data.totalCost,
                    scores: session.data.scores,
                    users: session.data.users ?? [],
                  })
                : []
            }
            headerProps={{
              title: sessionId,
              itemType: "SESSION",
              actions: [
                {
                  id: "session-options",
                  type: "dropdown",
                  label: "Session actions",
                  icon: MoreVertical,
                  iconOnly: true,
                  placement: "trailing",
                  items: sessionMenuItems,
                },
                ...(webCalloutAction
                  ? [
                      {
                        id: "web-callout",
                        type: "button" as const,
                        label: `Call ${webCalloutAction.endpointName}`,
                        icon: Webhook,
                        iconOnly: true,
                        disabled: webCalloutAction.isLoading,
                        isLoading: webCalloutAction.isLoading,
                        onClick: () => {
                          webCalloutAction
                            .invokeCallout()
                            .catch(() => undefined);
                        },
                      },
                    ]
                  : []),
                {
                  id: "download",
                  type: "button",
                  label: "Download JSON",
                  icon: Download,
                  iconOnly: true,
                  onClick: onDownloadSessionAsJson,
                },
                {
                  id: "navigation",
                  type: "custom",
                  pinned: true,
                  render: () =>
                    !router.query.peek && (
                      <DetailPageNav
                        currentId={sessionId}
                        path={(entry) =>
                          `/project/${projectId}/sessions/${entry.id}`
                        }
                        listKey="sessions"
                        compact
                      />
                    ),
                },
                {
                  id: "corrections",
                  type: "checkbox",
                  label: "Show corrections",
                  checked: showCorrections,
                  onCheckedChange: setShowCorrectionsForSession,
                },
              ],
            }}
          />
          <SessionReviewWorkspace projectId={projectId}>
            <div className="flex h-full flex-col overflow-auto">
              <div ref={parentRef} className="flex-1 overflow-auto p-4">
                <div
                  style={{
                    height: `${virtualizer.getTotalSize()}px`,
                    width: "100%",
                    position: "relative",
                  }}
                >
                  {virtualItems.map((virtualItem) => {
                    const trace = session.data?.traces[virtualItem.index];
                    if (!trace) return null;

                    return (
                      <SessionVirtualizedRow
                        key={virtualItem.key}
                        itemKey={String(virtualItem.key)}
                        measurementKey={`${String(virtualItem.key)}:${showCorrections}`}
                        source="legacy"
                        virtualItem={virtualItem}
                        virtualizer={virtualizer}
                      >
                        <LazyTraceRow
                          trace={trace}
                          projectId={projectId}
                          openPeek={openPeek}
                          traceCommentCounts={asCommentCounts(
                            traceCommentCounts.data,
                          )}
                          index={virtualItem.index}
                        />
                      </SessionVirtualizedRow>
                    );
                  })}
                </div>
              </div>
            </div>
          </SessionReviewWorkspace>
        </Page>
      </TraceReviewPanelProvider>
      <TablePeekViewTraceDetail
        itemType="TRACE"
        detailNavigationKey="traces"
        closePeek={closePeek}
        expandPeek={expandPeek}
        resolveDetailNavigationPath={resolveDetailNavigationPath}
        tableName="sessions"
        isV4={false}
        projectId={projectId}
      />
    </SessionDetailStoreProvider>
  );
};

export const SessionEventsWorkspace: React.FC<{
  sessionId: string;
  projectId: string;
  navigation?: SessionWorkspaceNavigation;
  treeContent?: React.ReactNode;
  renderTracePeek?: (entries: TraceDetailPageListEntry[]) => React.ReactNode;
}> = ({ sessionId, projectId, navigation, treeContent, renderTracePeek }) => {
  const viewSelection = useSessionViewSelection({
    projectId,
    sessionId,
    enabled: true,
  });
  const { filters: traceFilters, unmatchedTraces } =
    viewSelection.configuration;
  const session = api.sessions.byIdWithScoresFromEvents.useQuery(
    {
      sessionId,
      projectId: projectId,
    },
    {
      enabled: !!projectId && !!sessionId,
      retry: shouldRetryResourceQuery,
    },
  );

  const traceListFilters = traceFilters.filter((filter) => {
    if (filter.column === "traceName") return true;
    return unmatchedTraces === "hide";
  });
  const tracesQuery = api.sessions.tracesFromEvents.useQuery(
    {
      projectId,
      sessionId,
      filter: traceListFilters.length > 0 ? traceListFilters : undefined,
    },
    {
      enabled:
        !!projectId &&
        !!sessionId &&
        !viewSelection.isLoading &&
        !viewSelection.legacyFilterUnsupported,
      retry: shouldRetryResourceQuery,
    },
  );

  function renderWorkspace() {
    if (session.error?.data?.code === "UNAUTHORIZED")
      return <ErrorPage message="You do not have access to this session." />;

    if (session.error?.data?.code === "NOT_FOUND")
      return (
        <ErrorPage
          title="Session not found"
          message="The session is either still being processed or has been deleted."
          additionalButton={{
            label: "Retry",
            onClick: () => window.location.reload(),
          }}
        />
      );

    if (session.error && !session.data && !session.isFetching) {
      return (
        <ErrorPage
          title="Failed to load session"
          message="The session could not be loaded. Please try again."
          additionalButton={{
            label: "Retry",
            onClick: () => {
              session.refetch();
            },
          }}
        />
      );
    }

    if (viewSelection.legacyFilterUnsupported)
      return (
        <ErrorPage
          title="Legacy session view unavailable"
          message="This view or filter is unavailable or cannot be applied in the new session view."
          additionalButton={
            viewSelection.retryLegacyView
              ? { label: "Retry", onClick: viewSelection.retryLegacyView }
              : {
                  label: "Clear filter",
                  onClick: () => viewSelection.select("messages"),
                }
          }
        />
      );

    if (!session.data || viewSelection.isLoading) {
      return navigation?.activeView === "trace" ? (
        treeContent
      ) : (
        <SessionEventsLoadingPage projectId={projectId} sessionId={sessionId} />
      );
    }

    return (
      <LoadedSessionEventsPage
        sessionId={sessionId}
        projectId={projectId}
        session={session.data}
        traces={tracesQuery.data}
        isTracesSuccess={tracesQuery.isSuccess}
        viewSelection={viewSelection}
        navigation={navigation}
        treeContent={treeContent}
      />
    );
  }

  return (
    <>
      {renderWorkspace()}
      {renderTracePeek?.(
        tracesQuery.isSuccess
          ? tracesQuery.data.map(toTraceNavigationEntry)
          : [],
      )}
    </>
  );
};

function toTraceNavigationEntry(
  trace: EventSessionTrace,
): TraceDetailPageListEntry {
  return {
    id: trace.id,
    params: { timestamp: trace.timestamp.toISOString() },
  };
}

const noopOpenPeek = () => {};

function SessionEventsLoadingPage({
  projectId,
  sessionId,
}: {
  projectId: string;
  sessionId: string;
}) {
  return (
    <div className="flex h-full min-h-0 flex-col overflow-hidden">
      <TraceReviewPanelProvider
        key={`${projectId}:${sessionId}`}
        projectId={projectId}
      >
        <SessionReviewWorkspace projectId={projectId}>
          <div className="flex h-full min-h-0 flex-col overflow-hidden">
            <ConnectedModernSessionBodyTimeline
              sidebarMode="fixed"
              tracesState={{ type: "loading" }}
              projectId={projectId}
              sessionId={sessionId}
              openPeek={noopOpenPeek}
            />
          </div>
        </SessionReviewWorkspace>
      </TraceReviewPanelProvider>
    </div>
  );
}

const LoadedSessionEventsPage: React.FC<{
  sessionId: string;
  projectId: string;
  session: EventSession;
  traces: EventSessionTrace[] | undefined;
  isTracesSuccess: boolean;
  viewSelection: ReturnType<typeof useSessionViewSelection>;
  navigation?: SessionWorkspaceNavigation;
  treeContent?: React.ReactNode;
}> = ({
  sessionId,
  projectId,
  session,
  traces,
  isTracesSuccess,
  viewSelection,
  navigation,
  treeContent,
}) => {
  const parentReviewPanel = useTraceReviewPanelOptional();
  const router = useRouter();
  const { detailPagelists } = useDetailPageLists();
  const userSession = useSession();
  const capture = usePostHogClientCapture();
  const {
    filters: traceFilters,
    unmatchedTraces,
    viewMode,
  } = viewSelection.configuration;
  const sessionViewId = viewSelection.selectedId;
  const unsavedSessionView = viewSelection.draft;
  const modernFilters = sessionTraceFilterSchema.safeParse(traceFilters);
  const modernDraft = sessionTraceFilterSchema.safeParse(
    unsavedSessionView?.filters ?? [],
  );
  const selectSessionView = viewSelection.select;
  const { data: sessionSavedViews } = viewSelection.savedViews;
  const viewUtils = api.useUtils();
  const sessionViewPreferences = viewSelection.preferences;
  const pendingPreferenceUpdates = useRef(0);
  const canSetDefaultPin = useHasProjectAccess({
    projectId,
    scope: "SessionViews:CUD",
  });
  const setDefaultPin = api.sessionViews.setDefaultPin.useMutation({
    onSuccess: async () => {
      await viewUtils.sessionViews.list.invalidate({ projectId });
      await viewUtils.sessionViews.preferences.invalidate({ projectId });
    },
  });
  const setSessionViewPreferences = api.sessionViews.setPreferences.useMutation(
    {
      scope: {
        id: `session-view-preferences:${projectId}:${userSession.data?.user?.id}`,
      },
      onMutate: async ({ projectId, pinnedViewIds }) => {
        pendingPreferenceUpdates.current += 1;
        await viewUtils.sessionViews.preferences.cancel({ projectId });
        viewUtils.sessionViews.preferences.setData(
          { projectId },
          { pinnedViewIds },
        );
      },
      onSettled: () => {
        pendingPreferenceUpdates.current -= 1;
        if (pendingPreferenceUpdates.current === 0) {
          return viewUtils.sessionViews.preferences.invalidate({ projectId });
        }
      },
    },
  );
  const pinnedSessionViewIds = useMemo(
    () => sessionViewPreferences.data?.pinnedViewIds ?? ["messages"],
    [sessionViewPreferences.data?.pinnedViewIds],
  );
  const customSessionViews = [...(sessionSavedViews ?? [])].sort(
    (left, right) => {
      const leftIndex = pinnedSessionViewIds.indexOf(left.id);
      const rightIndex = pinnedSessionViewIds.indexOf(right.id);
      return (
        (leftIndex < 0 ? Infinity : leftIndex) -
        (rightIndex < 0 ? Infinity : rightIndex)
      );
    },
  );
  const isMessagesPinned = pinnedSessionViewIds.includes("messages");
  const canSavePrivateSessionView = useHasProjectAccess({
    projectId,
    scope: "TableViewPresets:CUD",
  });
  const canSaveProjectSessionView = useHasProjectAccess({
    projectId,
    scope: "SessionViews:CUD",
  });
  const canSaveSessionView =
    canSavePrivateSessionView || canSaveProjectSessionView;
  const allowedSessionViewOwnerships: SessionViewInput["ownership"][] = [
    ...(canSavePrivateSessionView ? ["PRIVATE" as const] : []),
    ...(canSaveProjectSessionView ? ["PROJECT" as const] : []),
  ];
  const updateSessionView = api.sessionViews.update.useMutation({
    onSuccess: () => viewUtils.annotationQueues.invalidate(),
  });
  const deleteSessionView = api.sessionViews.delete.useMutation();
  const duplicateSessionView = api.sessionViews.create.useMutation();
  const createSessionView = api.sessionViews.create.useMutation({
    onMutate: () => ({
      draft: viewSelection.draft,
      completeSave: viewSelection.saveDraft,
    }),
    onSuccess: async ({ view }, { projectId }, saveContext) => {
      capture("saved_views:create", {
        tableName: "session-detail",
        surface: "session_view",
        isV4: true,
        trigger: "save",
        filterCount: view.filters.length,
        viewMode: view.viewMode,
        unmatchedTraces: view.unmatchedTraces,
      });
      await Promise.all([
        viewUtils.sessionViews.list.cancel({ projectId }),
        viewUtils.sessionViews.preferences.cancel({ projectId }),
      ]);
      viewUtils.sessionViews.list.setData({ projectId }, (current) => [
        ...(current ?? []).filter((savedView) => savedView.id !== view.id),
        { ...view, canEdit: true, createdByUser: null },
      ]);
      viewUtils.sessionViews.preferences.setData({ projectId }, (current) => ({
        pinnedViewIds: [
          ...new Set([...(current?.pinnedViewIds ?? ["messages"]), view.id]),
        ],
      }));
      saveContext?.completeSave(view, saveContext.draft);
      await Promise.all([
        viewUtils.sessionViews.list.invalidate({ projectId }),
        viewUtils.sessionViews.preferences.invalidate({ projectId }),
      ]);
    },
  });
  const unpinSessionView = (id: string) => {
    setSessionViewPreferences.mutate({
      projectId,
      pinnedViewIds: pinnedSessionViewIds.filter((viewId) => viewId !== id),
      unpinnedViewIds: [id],
    });
    if (sessionViewId === id) {
      const nextViewId = [
        ...(isMessagesPinned ? ["messages"] : []),
        ...customSessionViews.map((view) => view.id),
      ].find(
        (viewId) => viewId !== id && pinnedSessionViewIds.includes(viewId),
      );
      selectSessionView(nextViewId ?? "");
    }
  };
  const pinSessionView = (id: string) => {
    setSessionViewPreferences.mutate({
      projectId,
      pinnedViewIds: [...new Set([...pinnedSessionViewIds, id])],
    });
    if (sessionViewId === "") selectSessionView(id);
  };
  const [showCorrections] = useLocalStorage("showCorrections", false);
  const [sessionDetailStore] = useState(() =>
    createSessionDetailStore({
      initialSessionId: sessionId,
      initialShowCorrections: showCorrections,
    }),
  );
  useEffect(() => {
    sessionDetailStore.getState().actions.resetForSession(sessionId);
  }, [sessionDetailStore, sessionId]);

  useEffect(() => {
    sessionDetailStore.getState().actions.setShowCorrections(showCorrections);
  }, [sessionDetailStore, showCorrections]);

  const traceCommentCounts =
    api.comments.getTraceCommentCountsBySessionId.useQuery(
      {
        projectId,
        sessionId,
      },
      { enabled: userSession.status === "authenticated" && Boolean(sessionId) },
    );

  const peekNavigationConfig = React.useMemo(
    () => ({
      expandConfig: {
        basePath: `/project/${projectId}/traces`,
        pathParam: "traceId",
        reader: "trace" as const,
      },
      // traceId: not written here, but cleared so a v4-dialect shared URL
      // cannot pin the trace peek (LFE-11041).
      queryParams: ["observation", "display", "timestamp", "traceId"],
      tableName: "session-events",
      isV4: true,
      // observationId: set by a card's "Open in trace view" on a truncated
      // observation so the peek opens AT that observation (LFE-10958).
      extractParamsValuesFromRow: (row: {
        timestamp: Date;
        observationId?: string;
      }) => ({
        timestamp: row.timestamp.toISOString(),
        ...(row.observationId ? { observation: row.observationId } : {}),
      }),
    }),
    [projectId],
  );
  const { openPeek } = usePeekNavigation(peekNavigationConfig);

  const reviewContent = (
    <DialogController<
      | { action: "customize" }
      | {
          view: Pick<
            RouterOutputs["sessionViews"]["list"][number],
            | "id"
            | "name"
            | "filters"
            | "viewMode"
            | "unmatchedTraces"
            | "canEdit"
            | "ownership"
          >;
          action: "edit" | "delete" | "duplicate" | "promote-and-pin";
        }
    >
      key={`view-action:${projectId}:${sessionId}`}
      renderDialog={({ state, closeDialog, isOpen }) => {
        if (state.action === "customize") {
          return (
            <ConnectedSessionCustomizationDialog
              variant={{ type: "customize" }}
              isOpen={isOpen}
              projectId={projectId}
              sessionId={sessionId}
              sessionIds={(detailPagelists.sessions ?? []).map(({ id }) => id)}
              initialFilters={traceFilters}
              initialUnmatchedTraces={unmatchedTraces}
              initialViewMode={viewMode}
              onApply={({ filters, unmatchedTraces, viewMode }) => {
                viewSelection.customize({
                  filters,
                  unmatchedTraces,
                  viewMode,
                });
                closeDialog();
              }}
            />
          );
        }
        if (state.action === "promote-and-pin") {
          return (
            <Dialog
              title="Convert to a project view and pin by default?"
              text={
                setDefaultPin.error?.message
                  ? `Could not convert and pin this view: ${setDefaultPin.error.message}`
                  : "This view will become visible to everyone with project-view access and pinned by default for the project. Personal pin choices are kept. It cannot be made private again."
              }
              actions={[
                {
                  label: "Convert and pin by default",
                  loading: setDefaultPin.isPending,
                  disabled: !canSetDefaultPin || !state.view.canEdit,
                  onClick: async () => {
                    if (
                      !canSetDefaultPin ||
                      !state.view.canEdit ||
                      setDefaultPin.isPending
                    )
                      return;
                    try {
                      await setDefaultPin.mutateAsync({
                        projectId,
                        id: state.view.id,
                        isPinnedByDefaultForProject: true,
                        promoteToProject: true,
                      });
                      closeDialog();
                    } catch {
                      // Keep the confirmation open so conversion can be retried.
                    }
                  },
                },
              ]}
            />
          );
        }
        if (state.action === "delete") {
          return (
            <SessionDeleteViewDialog
              view={state.view}
              canEdit={canSaveSessionView && state.view.canEdit}
              isPending={deleteSessionView.isPending}
              error={deleteSessionView.error?.message}
              onDelete={async () => {
                if (
                  !canSaveSessionView ||
                  !state.view.canEdit ||
                  deleteSessionView.isPending ||
                  state.view.id === "messages"
                )
                  return;
                try {
                  await deleteSessionView.mutateAsync({
                    projectId,
                    id: state.view.id,
                  });
                  capture("saved_views:delete", {
                    tableName: "session-detail",
                    surface: "session_view",
                    isV4: true,
                  });
                  if (sessionViewId === state.view.id) {
                    const nextViewId = isMessagesPinned
                      ? "messages"
                      : customSessionViews.find(
                          (view) =>
                            view.id !== state.view.id &&
                            pinnedSessionViewIds.includes(view.id),
                        )?.id;
                    viewSelection.selectIfUnchanged(nextViewId ?? "");
                  }
                  await viewUtils.sessionViews.list.invalidate({
                    projectId,
                  });
                  await viewUtils.sessionViews.preferences.invalidate({
                    projectId,
                  });
                  closeDialog();
                } catch {
                  // Keep mutation errors visible so deletion can be retried.
                }
              }}
            />
          );
        }
        if (state.action === "duplicate") {
          return (
            <SessionDuplicateViewDialog
              view={state.view}
              canEdit={canSaveSessionView}
              allowedOwnerships={allowedSessionViewOwnerships}
              isPending={duplicateSessionView.isPending}
              error={duplicateSessionView.error?.message}
              onSubmit={async (name, ownership) => {
                if (
                  !canSaveSessionView ||
                  duplicateSessionView.isPending ||
                  !name.trim()
                )
                  return;
                try {
                  const result = await duplicateSessionView.mutateAsync({
                    projectId,
                    name: name.trim(),
                    ownership,
                    filters: state.view.filters,
                    viewMode: state.view.viewMode,
                    unmatchedTraces: state.view.unmatchedTraces,
                  });
                  capture("saved_views:create", {
                    tableName: "session-detail",
                    surface: "session_view",
                    isV4: true,
                    trigger: "duplicate",
                    filterCount: result.view.filters.length,
                    viewMode: result.view.viewMode,
                    unmatchedTraces: result.view.unmatchedTraces,
                  });
                  viewSelection.selectSaved(result.view);
                  await viewUtils.sessionViews.list.invalidate({
                    projectId,
                  });
                  await viewUtils.sessionViews.preferences.invalidate({
                    projectId,
                  });
                  closeDialog();
                } catch {
                  // Keep mutation errors visible so duplication can be retried.
                }
              }}
            />
          );
        }
        if (state.action === "edit") {
          return (
            <ConnectedSessionCustomizationDialog
              projectId={projectId}
              sessionId={sessionId}
              sessionIds={(detailPagelists.sessions ?? []).map(({ id }) => id)}
              isOpen={isOpen}
              initialFilters={state.view.filters}
              initialUnmatchedTraces={state.view.unmatchedTraces}
              initialViewMode={state.view.viewMode}
              variant={{
                type: "edit",
                initialName: state.view.name,
                ownership: state.view.ownership,
                canPromoteToProject: canSaveProjectSessionView,
                pending: updateSessionView.isPending,
                disabled: !canSaveSessionView || !state.view.canEdit,
                error: updateSessionView.error?.message,
              }}
              onApply={async ({
                name,
                filters,
                unmatchedTraces,
                viewMode,
                ownership,
              }) => {
                const parsedFilters =
                  sessionTraceFilterSchema.safeParse(filters);
                if (
                  !canSaveSessionView ||
                  !state.view.canEdit ||
                  updateSessionView.isPending ||
                  !parsedFilters.success
                )
                  return;
                try {
                  const result = await updateSessionView.mutateAsync({
                    projectId,
                    id: state.view.id,
                    name,
                    filters: parsedFilters.data,
                    viewMode,
                    unmatchedTraces,
                    ownership,
                  });
                  capture("saved_views:update_config", {
                    tableName: "session-detail",
                    surface: "session_view",
                    isV4: true,
                    filterCount: filters.length,
                    viewMode,
                    unmatchedTraces,
                  });
                  if (sessionViewId === result.view.id)
                    viewSelection.selectSaved(result.view);
                  await viewUtils.sessionViews.list.invalidate({
                    projectId,
                  });
                  closeDialog();
                } catch {
                  // Keep mutation errors visible so saving can be retried.
                }
              }}
            />
          );
        }
        return assertUnreachable(state.action);
      }}
    >
      {({ openDialog }) => {
        const openViewAction = (state: Parameters<typeof openDialog>[0]) => {
          updateSessionView.reset();
          deleteSessionView.reset();
          duplicateSessionView.reset();
          setDefaultPin.reset();
          openDialog(state);
        };
        const handleViewAction = (
          id: string,
          action: Parameters<
            React.ComponentProps<
              typeof ModernSession
            >["viewTabs"]["onViewAction"]
          >[1],
        ) => {
          if (!canSaveSessionView) return;
          if (id === "messages") {
            if (action !== "duplicate") return;
            openViewAction({
              action,
              view: {
                id: "messages",
                name: "Messages",
                filters: [],
                viewMode: "conversational",
                unmatchedTraces: "show",
                canEdit: false,
                ownership: "PROJECT",
              },
            });
            return;
          }
          const view = customSessionViews.find((view) => view.id === id);
          if (!view) return;
          if (action !== "duplicate" && !view.canEdit) return;
          openViewAction({ action, view });
        };
        const handleViewSelection = (id: string) => {
          if (id === sessionViewId) return;
          const viewKind = id === "messages" || id === "unsaved" ? id : "saved";
          capture("saved_views:view_selected", {
            tableName: "session-detail",
            surface: "session_view",
            isV4: true,
            viewKind,
          });
          selectSessionView(id);
        };
        const handleSetDefaultPin = (
          id: string,
          isPinnedByDefaultForProject: boolean,
        ) => {
          if (!canSetDefaultPin) return;
          const view = customSessionViews.find((view) => view.id === id);
          if (!view) return;
          if (view.ownership === "PRIVATE") {
            if (!view.canEdit || !isPinnedByDefaultForProject) return;
            openViewAction({ action: "promote-and-pin", view });
            return;
          }
          setDefaultPin.mutate({
            projectId,
            id,
            isPinnedByDefaultForProject,
          });
        };
        return (
          <DialogController<{ type: "save" } | { type: "manage" }>
            key={`save-view:${projectId}:${sessionId}`}
            renderDialog={({ closeDialog, state }) =>
              state.type === "manage" ? (
                <ConnectedSessionManageViewsDialog
                  projectId={projectId}
                  onApplyLegacyFilters={(filters) => {
                    viewSelection.selectLegacy(filters);
                    closeDialog();
                  }}
                  pinnedViewIds={pinnedSessionViewIds}
                  onReorder={(ids) =>
                    setSessionViewPreferences.mutate({
                      projectId,
                      pinnedViewIds: ids,
                    })
                  }
                  onPin={pinSessionView}
                  onUnpin={unpinSessionView}
                  error={setDefaultPin.error?.message}
                  onSetDefaultPin={
                    canSetDefaultPin ? handleSetDefaultPin : undefined
                  }
                  onEditView={(id) => {
                    if (!canSaveSessionView) return;
                    const view = customSessionViews.find(
                      (view) => view.id === id,
                    );
                    if (view?.canEdit) openViewAction({ view, action: "edit" });
                  }}
                  onDeleteView={(id) => {
                    if (!canSaveSessionView) return;
                    const view = customSessionViews.find(
                      (view) => view.id === id,
                    );
                    if (view?.canEdit)
                      openViewAction({ view, action: "delete" });
                  }}
                />
              ) : (
                <ModernSessionSaveViewDialogContent
                  showOwnership
                  isSaving={createSessionView.isPending}
                  error={createSessionView.error?.message}
                  allowedOwnerships={allowedSessionViewOwnerships}
                  onSave={(name, ownership) => {
                    if (!modernFilters.success) return;
                    createSessionView.mutate(
                      {
                        projectId,
                        name,
                        ownership,
                        filters: modernFilters.data,
                        viewMode,
                        unmatchedTraces,
                      },
                      { onSuccess: closeDialog },
                    );
                  }}
                />
              )
            }
          >
            {({ openDialog: openSessionViewDialog }) => (
              <div className="flex h-full min-h-0 flex-col overflow-hidden">
                <SessionReviewWorkspace
                  projectId={projectId}
                  enabled={navigation?.activeView !== "trace"}
                >
                  <div className="flex h-full min-h-0 flex-col overflow-hidden">
                    <ModernSession
                      navigation={navigation}
                      activePeek={navigation?.activePeek}
                      treeContent={treeContent}
                      viewMode={viewMode}
                      viewTabs={{
                        canManageViews: canSaveSessionView,
                        onSetDefaultPin: canSetDefaultPin
                          ? handleSetDefaultPin
                          : undefined,
                        onViewAction: handleViewAction,
                        isMessagesPinned,
                        value: sessionViewId,
                        onSaveUnsaved:
                          canSaveSessionView && modernDraft.success
                            ? () => {
                                selectSessionView("unsaved");
                                openSessionViewDialog({ type: "save" });
                              }
                            : undefined,
                        onEditUnsaved: modernDraft.success
                          ? () => {
                              selectSessionView("unsaved");
                              openViewAction({ action: "customize" });
                            }
                          : undefined,
                        onRemoveUnsaved: viewSelection.removeDraft,
                        hasUnsavedView:
                          sessionViewId === "unsaved" ||
                          unsavedSessionView !== null,
                        savedViews: customSessionViews.filter((view) =>
                          pinnedSessionViewIds.includes(view.id),
                        ),
                        onUnpin: unpinSessionView,
                        onManageViews: () =>
                          openSessionViewDialog({ type: "manage" }),
                        onValueChange: handleViewSelection,
                        onCreate: modernFilters.success
                          ? () => openViewAction({ action: "customize" })
                          : undefined,
                      }}
                      canEditFilters={modernFilters.success}
                      onSaveView={
                        canSaveSessionView &&
                        modernFilters.success &&
                        sessionViewId === "unsaved"
                          ? () => openSessionViewDialog({ type: "save" })
                          : undefined
                      }
                      customization={{
                        activeFilterCount: traceFilters.length,
                        onCustomizeView: () => {
                          if (!modernFilters.success) return;
                          const view = canSaveSessionView
                            ? customSessionViews.find(
                                (view) =>
                                  view.id === sessionViewId && view.canEdit,
                              )
                            : undefined;
                          openViewAction(
                            view
                              ? { action: "edit", view }
                              : { action: "customize" },
                          );
                        },
                        onClearFilters: () =>
                          selectSessionView(isMessagesPinned ? "messages" : ""),
                      }}
                      session={session}
                      tracesState={
                        isTracesSuccess
                          ? { type: "loaded", traces: traces ?? [] }
                          : { type: "loading" }
                      }
                      projectId={projectId}
                      sessionId={sessionId}
                      openPeek={navigation?.onOpenTrace ?? openPeek}
                      traceCommentCounts={asCommentCounts(
                        traceCommentCounts.data,
                      )}
                      filterState={traceFilters}
                      filterMeasurementKey={`${showCorrections}:${JSON.stringify(traceFilters)}`}
                      onFilterObservationByName={
                        viewSelection.filterObservationByName
                      }
                    />
                  </div>
                </SessionReviewWorkspace>
              </div>
            )}
          </DialogController>
        );
      }}
    </DialogController>
  );
  return (
    <SessionDetailStoreProvider store={sessionDetailStore}>
      {parentReviewPanel ? (
        reviewContent
      ) : (
        <TraceReviewPanelProvider
          key={`${projectId}:${sessionId}`}
          projectId={projectId}
          initialComments={
            router.query.peek
              ? undefined
              : getCommentDrawerInitialStateFromUrl(router.query)
          }
        >
          {reviewContent}
        </TraceReviewPanelProvider>
      )}
    </SessionDetailStoreProvider>
  );
};

export const SessionIO = ({
  traceId,
  projectId,
  timestamp,
  environment,
  showCorrections,
}: {
  traceId: string;
  projectId: string;
  timestamp: Date;
  environment?: string | null;
  showCorrections: boolean;
}) => {
  const trace = api.traces.byId.useQuery(
    { traceId, projectId, timestamp },
    {
      enabled: typeof traceId === "string",
      trpc: {
        context: {
          skipBatch: true,
        },
      },
      refetchOnMount: false,
    },
  );

  // Parse trace data in Web Worker (non-blocking)
  const { parsedInput, parsedOutput, isParsing } = useParsedTrace({
    traceId,
    input: trace.data?.input,
    output: trace.data?.output,
    metadata: undefined,
  });
  const previewEnvironment =
    environment ?? trace.data?.environment ?? undefined;

  return (
    <div className="flex w-full flex-col gap-2 overflow-hidden p-0">
      {!trace.data ? (
        <JsonSkeleton
          className="h-full w-full overflow-hidden px-2 py-1"
          numRows={4}
        />
      ) : trace.data.input || trace.data.output ? (
        <IOPreview
          key={traceId}
          input={trace.data.input}
          output={trace.data.output}
          parsedInput={parsedInput}
          parsedOutput={parsedOutput}
          isParsing={isParsing}
          hideIfNull
          projectId={projectId}
          traceId={traceId}
          environment={previewEnvironment}
          showCorrections={showCorrections}
        />
      ) : (
        <div className="text-muted-foreground p-2 text-xs">
          This trace has no input or output.
        </div>
      )}
    </div>
  );
};
