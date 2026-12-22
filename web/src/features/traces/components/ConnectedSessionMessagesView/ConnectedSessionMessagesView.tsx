/* eslint-disable boundaries/dependencies -- TODO: component privacy */
import { useMemo, useState } from "react";
import { useRouter } from "next/router";
import { ErrorBoundary } from "@sentry/nextjs";
import { useSessionMessageTraces } from "@/src/features/traces/hooks/useSessionMessageTraces";
import { InlineButton } from "@/src/components/design-system/InlineButton/InlineButton";
import { useSelection } from "@/src/features/traces/contexts/SelectionProvider";
import { useTraceData } from "@/src/features/traces/contexts/TraceDataProvider";
import { traceNodeId } from "@/src/features/traces/fns/treeBuilding";
import { useSessionTraceTranscripts } from "@/src/features/sessions/hooks/useSessionTraceTranscripts";
import { useSessionConversationTimelineController } from "@/src/features/sessions/hooks/useSessionConversationTimelineController";
import {
  SessionConversationTimeline,
  type SessionConversationTimelineTraceItem,
} from "@/src/features/sessions/components/ConnectedModernSessionBodyTimeline/components/ConnectedSessionConversationTimeline/components/SessionConversationalView/components/SessionConversationTimeline/SessionConversationTimeline";
import { getSessionConversationEntries } from "@/src/features/sessions/components/ConnectedModernSessionBodyTimeline/components/ConnectedSessionConversationTimeline/fns/getSessionConversationEntries";
import { getSessionTranscriptThreads } from "@/src/features/sessions/components/ConnectedModernSessionBodyTimeline/components/ConnectedSessionConversationTimeline/fns/getSessionTranscriptThreads";
const TRANSCRIPT_CHUNK_SIZE = 20;

export function ConnectedSessionMessagesView({
  projectId,
  sessionId,
  enabled,
}: {
  projectId: string;
  sessionId: string;
  enabled: boolean;
}) {
  const router = useRouter();
  const { nodeMap, trace: anchorTrace } = useTraceData();
  const { openDetails, selectedNodeId } = useSelection();
  const initialTraceId =
    (selectedNodeId ? nodeMap.get(selectedNodeId)?.traceId : undefined) ??
    anchorTrace?.id;
  const tracesQuery = useSessionMessageTraces({
    projectId,
    sessionId,
    enabled,
  });
  const traces = useMemo(() => tracesQuery.data ?? [], [tracesQuery.data]);
  const [loadedTraceCount, setLoadedTraceCount] = useState(
    TRANSCRIPT_CHUNK_SIZE,
  );
  const targetIndex = initialTraceId
    ? traces.findIndex((trace) => trace.id === initialTraceId)
    : -1;
  const transcriptWindow =
    targetIndex >= 0
      ? Math.ceil((targetIndex + 1) / TRANSCRIPT_CHUNK_SIZE) *
        TRANSCRIPT_CHUNK_SIZE
      : loadedTraceCount;
  const results = useSessionTraceTranscripts({
    projectId,
    traces: traces.map((trace, index) => ({ trace, turnNumber: index + 1 })),
    activeTraceIds: new Set(
      enabled
        ? traces
            .slice(0, Math.max(loadedTraceCount, transcriptWindow))
            .map((trace) => trace.id)
        : [],
    ),
  });
  const entries = getSessionConversationEntries(
    traces.map((trace) => {
      const result = results.get(trace.id);
      return {
        trace,
        transcript: result?.state === "loaded" ? result.transcript : undefined,
      };
    }),
  );
  const traceIndexById = new Map(
    traces.map((trace, index) => [trace.id, index]),
  );
  const timelineItems = entries.map((entry) => ({
    trace: traces[entry.traceIndex]!,
    itemId: entry.itemId,
  }));
  const prefixLoaded =
    targetIndex < 0 ||
    traces.slice(0, targetIndex + 1).every((trace) => {
      const result = results.get(trace.id);
      return result !== undefined && result.state !== "loading";
    });
  const controller = useSessionConversationTimelineController(
    timelineItems,
    (visibleTraceIds) => {
      const lastVisibleIndex = visibleTraceIds.reduce(
        (last, id) => Math.max(last, traceIndexById.get(id) ?? -1),
        -1,
      );
      setLoadedTraceCount((current) =>
        Math.max(
          current,
          Math.ceil((lastVisibleIndex + 1) / TRANSCRIPT_CHUNK_SIZE) *
            TRANSCRIPT_CHUNK_SIZE,
        ),
      );
    },
    initialTraceId,
    Boolean(tracesQuery.data) && prefixLoaded,
  );
  const openTrace = (
    row: (typeof traces)[number],
    observationId: string | undefined,
  ) => {
    const { traceView, observation, traceTab, ...query } = router.query;
    const observationNode = observationId
      ? [...nodeMap.values()].find(
          (node) =>
            node.traceId === row.id &&
            (node.observationId ?? node.id) === observationId,
        )
      : undefined;
    // Opening mobile details also writes URL state, so wait for the new route.
    return router
      .replace(
        {
          pathname: router.pathname,
          query: {
            ...query,
            aggregation: "session",
            observation: observationId
              ? (observationNode?.id ?? `${row.id}:${observationId}`)
              : traceNodeId(row.id),
          },
        },
        undefined,
        { shallow: true },
      )
      .then(() => openDetails());
  };

  const timelineTraces: SessionConversationTimelineTraceItem[] = entries.map(
    (entry) => {
      const trace = traces[entry.traceIndex]!;
      const result = results.get(trace.id);
      const state = (() => {
        if (!result || result.state === "loading")
          return { type: "loading" as const };
        if (result.state === "error") return { type: "error" as const };
        const { visibleThreads, hiddenThreadCount } =
          getSessionTranscriptThreads(result.transcript);
        if (visibleThreads.length === 0 && hiddenThreadCount === 0)
          return { type: "empty" as const };
        return { type: "transcript" as const, result };
      })();
      return {
        ...entry,
        trace,
        turnNumber: entry.traceIndex + 1,
        variant: "embedded-session",
        state,
        scrollTarget: null,
        onOpenTrace: () => openTrace(trace, undefined),
        onOpenObservation: (id) => openTrace(trace, id),
      };
    },
  );

  if (tracesQuery.isError) {
    return (
      <div role="alert" className="p-3 text-sm">
        Could not load session messages.{" "}
        <InlineButton text="Retry" onClick={() => tracesQuery.refetch()} />
      </div>
    );
  }

  if (!tracesQuery.data)
    return (
      <SessionConversationTimeline
        variant="loading"
        surface="embedded-session"
      />
    );
  if (traces.length === 0)
    return (
      <div className="text-muted-foreground p-3 text-sm">
        This session has no messages.
      </div>
    );
  return (
    <div className="relative h-full min-h-0">
      <div
        className={
          controller.entrySettled
            ? "h-full min-h-0"
            : "invisible h-full min-h-0"
        }
      >
        <ErrorBoundary
          key={sessionId}
          fallback={
            <div className="text-muted-foreground p-3 text-sm">
              Unprocessable content.
            </div>
          }
        >
          <SessionConversationTimeline
            variant="ready"
            traces={timelineTraces}
            controller={controller}
          />
        </ErrorBoundary>
      </div>
      {controller.entrySettled ? null : (
        <div className="absolute inset-0 overflow-auto">
          <SessionConversationTimeline
            variant="loading"
            surface="embedded-session"
          />
        </div>
      )}
    </div>
  );
}
