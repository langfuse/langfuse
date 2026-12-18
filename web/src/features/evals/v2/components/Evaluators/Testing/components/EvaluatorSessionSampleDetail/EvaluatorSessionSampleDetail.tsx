import { useEffect, useMemo } from "react";
import type { FilterState } from "@langfuse/shared";

import { InlineErrorState } from "@/src/components/design-system/InlineErrorState/InlineErrorState";
import { EmptyState } from "@/src/components/illustrations/EmptyState/EmptyState";
import { SampleHeader } from "@/src/features/evals/v2/components/Evaluators/Testing/components/SampleHeader/SampleHeader";
import {
  useEvaluatorSessionSamples,
  type SessionSample,
} from "@/src/features/evals/v2/hooks/useEvaluatorSessionSamples";
import { useEvaluatorSetupStore } from "@/src/features/evals/v2/store/evaluatorSetupStore/EvaluatorSetupStoreProvider";
import { DetailPageNav } from "@/src/features/navigate-detail-pages/DetailPageNav";
import { useDetailPageLists } from "@/src/features/navigate-detail-pages/DetailPageListsProvider";
import type { AbsoluteTimeRange } from "@/src/utils/date-range-utils";
import { buildLocalIsoDatePresentation } from "@/src/utils/dates";

const SESSION_SAMPLE_LIST_KEY = "evaluator-session-samples";

/** Keeps a selected session that still matches; otherwise selects the newest match, if any. */
function resolveSessionSelection(
  sessions: SessionSample[],
  selectedSessionId: string | null,
) {
  const selectedSessionMatches = sessions.some(
    (session) => session.sessionId === selectedSessionId,
  );
  return (selectedSessionId === null && sessions.length > 0) ||
    (selectedSessionId !== null && !selectedSessionMatches)
    ? (sessions[0] ?? null)
    : undefined;
}

/** One matching session at a time, under a title row with prev/next arrows. */
export function EvaluatorSessionSampleDetail({
  projectId,
  title,
  timeRange,
  filter,
}: {
  projectId: string;
  title: string;
  timeRange: AbsoluteTimeRange | null;
  filter: FilterState;
}) {
  const sessionSamples = useEvaluatorSessionSamples({
    projectId,
    timeRange,
    filter,
  });
  const selectedSessionId = useEvaluatorSetupStore(
    (state) => state.selectedSession?.sessionId ?? null,
  );
  const setSelectedSession = useEvaluatorSetupStore(
    (state) => state.actions.setSelectedSession,
  );
  const { setDetailPageList } = useDetailPageLists();
  const entries = useMemo(
    () =>
      (sessionSamples.data ?? []).map((session) => ({
        id: session.sessionId,
      })),
    [sessionSamples.data],
  );
  useEffect(() => {
    setDetailPageList(SESSION_SAMPLE_LIST_KEY, entries);
    return () => setDetailPageList(SESSION_SAMPLE_LIST_KEY, []);
  }, [entries, setDetailPageList]);

  const sessions = sessionSamples.data ?? [];
  const selected =
    sessions.find((session) => session.sessionId === selectedSessionId) ?? null;
  const selectionToReconcile =
    sessionSamples.isSuccess && !sessionSamples.isFetching
      ? resolveSessionSelection(sessions, selectedSessionId)
      : undefined;
  const timestamp = selected
    ? buildLocalIsoDatePresentation({ date: selected.timestamp })
    : null;
  const cardContent = (() => {
    if (sessionSamples.error) {
      return (
        <div className="flex min-h-0 flex-1 items-center-safe justify-center-safe overflow-y-auto p-6">
          <InlineErrorState
            message="Couldn't load sessions"
            description={sessionSamples.error.message}
            onRetry={() => {
              sessionSamples.refetch();
            }}
            isRetrying={sessionSamples.isFetching}
          />
        </div>
      );
    }
    if (sessionSamples.isSuccess && sessions.length === 0) {
      return (
        <div className="text-muted-foreground flex min-h-0 flex-1 items-center justify-center p-6 text-sm">
          No sessions in this time range.
        </div>
      );
    }
    return (
      <div className="flex min-h-0 flex-1 items-center-safe justify-center-safe overflow-y-auto">
        <EmptyState size="sm">
          <EmptyState.Illustration
            drawing="sessions"
            motion="subtle"
            backdrop="grid"
            accent="none"
          />
          <EmptyState.Title level="h4">
            Session messages are coming soon
          </EmptyState.Title>
          <EmptyState.Description>
            Soon you can preview the messages of the selected session and test
            the evaluator on them.
          </EmptyState.Description>
        </EmptyState>
      </div>
    );
  })();

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-2">
      <div
        ref={
          selectionToReconcile !== undefined
            ? (element) => {
                // Commit fresh query results through the existing selection owner without a data-sync effect.
                if (element) setSelectedSession(selectionToReconcile);
              }
            : undefined
        }
        hidden
      />
      <SampleHeader
        title={title}
        count={null}
        nav={
          selected && sessions.length > 1 ? (
            <DetailPageNav
              currentId={selected.sessionId}
              listKey={SESSION_SAMPLE_LIST_KEY}
              orientation="horizontal"
              compact
              path={() => ""}
              onNavigate={(entry) => {
                const next = sessions.find(
                  (session) => session.sessionId === entry.id,
                );
                if (next) setSelectedSession(next);
              }}
            />
          ) : null
        }
      >
        {selected ? (
          <>
            {/* In a tight row the session ID gives way before the title. */}
            <span
              className="ph-no-capture text-muted-foreground ml-auto max-w-48 min-w-0 shrink-100 truncate font-mono text-xs"
              title={selected.sessionId}
            >
              {selected.sessionId}
            </span>
            <span
              className="text-muted-foreground font-mono text-xs whitespace-nowrap"
              title={timestamp?.title}
            >
              {timestamp?.display}
            </span>
          </>
        ) : null}
      </SampleHeader>
      <div className="bg-card flex min-h-0 flex-1 flex-col overflow-hidden rounded-lg border">
        {cardContent}
      </div>
    </div>
  );
}
