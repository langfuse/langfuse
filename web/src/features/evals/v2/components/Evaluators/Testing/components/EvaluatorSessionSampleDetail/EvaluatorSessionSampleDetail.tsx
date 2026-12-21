import { useEffect, useMemo } from "react";
import type { FilterState } from "@langfuse/shared";

import { ErrorBoundary } from "@sentry/nextjs";

import { Callout } from "@/src/components/design-system/Callout/Callout";
import { InlineErrorState } from "@/src/components/design-system/InlineErrorState/InlineErrorState";
import { EmptyState } from "@/src/components/illustrations/EmptyState/EmptyState";
import { SampleHeader } from "@/src/features/evals/v2/components/Evaluators/Testing/components/SampleHeader/SampleHeader";
import {
  selectSessionSample,
  useEvaluatorSessionSamples,
  type SessionSample,
} from "@/src/features/evals/v2/hooks/useEvaluatorSessionSamples";
import { useEvaluatorSetupStore } from "@/src/features/evals/v2/store/evaluatorSetupStore/EvaluatorSetupStoreProvider";
import { DetailPageNav } from "@/src/features/navigate-detail-pages/DetailPageNav";
import { useDetailPageLists } from "@/src/features/navigate-detail-pages/DetailPageListsProvider";
import { TraceMessagesView } from "@/src/features/traces/components/TraceMessagesView/TraceMessagesView";
import { api, type RouterOutputs } from "@/src/utils/api";
import type { AbsoluteTimeRange } from "@/src/utils/date-range-utils";
import { buildLocalIsoDatePresentation } from "@/src/fns/dates/buildLocalIsoDatePresentation.pure";

const SESSION_SAMPLE_LIST_KEY = "evaluator-session-samples";

const SESSION_UNAVAILABLE_COPY: Record<
  NonNullable<
    RouterOutputs["events"]["transcriptBySessionId"]["unavailableReason"]
  >,
  { title: string; description: string }
> = {
  too_large: {
    title: "Session is too large to evaluate",
    description:
      "Its messages exceed the transcript size limit, so session evaluators skip it.",
  },
  too_many_observations: {
    title: "Session has too many observations to evaluate",
    description:
      "It exceeds the observation limit for a session transcript, so session evaluators skip it.",
  },
  no_messages: {
    title: "No messages in this session",
    description:
      "None of its observations hold messages, so there is nothing to evaluate.",
  },
};

/** One matching session at a time, under a title row with prev/next arrows. */
export function EvaluatorSessionSampleDetail({
  projectId,
  title,
  sessionWindow,
  filter,
}: {
  projectId: string;
  title: string;
  sessionWindow: AbsoluteTimeRange;
  filter: FilterState;
}) {
  const sessionSamples = useEvaluatorSessionSamples({
    projectId,
    sessionWindow,
    filter,
  });
  const pickedSessionId = useEvaluatorSetupStore(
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
  const selected = selectSessionSample(sessions, pickedSessionId);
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
    if (!selected) {
      return <TraceMessagesView variant="loading" />;
    }
    return (
      <SessionSampleMessages
        key={selected.sessionId}
        projectId={projectId}
        session={selected}
      />
    );
  })();

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-2">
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

/** The selected session's messages, as one transcript a session evaluator reads. */
function SessionSampleMessages({
  projectId,
  session,
}: {
  projectId: string;
  session: SessionSample;
}) {
  const { data, isLoading, error, refetch, isFetching } =
    api.events.transcriptBySessionId.useQuery(
      {
        projectId,
        sessionId: session.sessionId,
        timestamp: session.timestamp,
      },
      // The sample shows every error inline.
      { staleTime: 60 * 1_000, meta: { silentAllErrors: true } },
    );

  if (error) {
    return (
      <div className="flex min-h-0 flex-1 items-center-safe justify-center-safe overflow-y-auto p-6">
        <InlineErrorState
          message="Couldn't load messages"
          description={error.message}
          onRetry={() => {
            refetch();
          }}
          isRetrying={isFetching}
        />
      </div>
    );
  }

  if (data?.unavailableReason) {
    const copy = SESSION_UNAVAILABLE_COPY[data.unavailableReason];
    return (
      <div className="flex min-h-0 flex-1 items-center-safe justify-center-safe overflow-y-auto">
        <EmptyState size="sm">
          <EmptyState.Illustration
            drawing="sessions"
            motion="subtle"
            backdrop="grid"
            accent="none"
          />
          <EmptyState.Title level="h4">{copy.title}</EmptyState.Title>
          <EmptyState.Description>{copy.description}</EmptyState.Description>
        </EmptyState>
      </div>
    );
  }

  const state = getTranscriptState({ isLoading, data });

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="shrink-0 px-3 pt-3">
        <Callout variant="info" align="top" actions={[]}>
          <p>
            Session evaluators run once a session has been idle for the
            project&apos;s idle time.
          </p>
        </Callout>
      </div>
      <ErrorBoundary
        fallback={
          <div className="text-muted-foreground p-3 text-sm">
            Unprocessable content.
          </div>
        }
      >
        <TraceMessagesView.Transcript
          source={{ id: session.sessionId, name: null }}
          transcript={data?.transcript}
          state={state}
          embedded
          threadLabels
        />
      </ErrorBoundary>
    </div>
  );
}

function getTranscriptState({
  isLoading,
  data,
}: {
  isLoading: boolean;
  data: RouterOutputs["events"]["transcriptBySessionId"] | undefined;
}) {
  if (isLoading) return { type: "loading" as const };
  if (!data?.transcript) return { type: "empty" as const };
  return {
    type: "transcript" as const,
    result: {
      state: "loaded" as const,
      transcript: data.transcript,
      cutoff: false,
    },
  };
}
