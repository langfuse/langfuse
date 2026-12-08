/* eslint-disable boundaries/dependencies -- TODO: component privacy */
import { useMemo, useRef, useState, type ComponentProps } from "react";
import { useRouter } from "next/router";
import { ErrorBoundary } from "@sentry/nextjs";
import { useSessionMessageTraces } from "@/src/features/traces/hooks/useSessionMessageTraces";
import { Button } from "@/src/components/design-system/Button/Button";
import { useSelection } from "@/src/features/traces/contexts/SelectionProvider";
import { useTraceData } from "@/src/features/traces/contexts/TraceDataProvider";
import { traceNodeId } from "@/src/features/traces/fns/treeBuilding";
import { useSessionTraceTranscripts } from "@/src/features/sessions/hooks/useSessionTraceTranscripts";
import { useSessionConversationTimelineController } from "@/src/features/sessions/hooks/useSessionConversationTimelineController";
import { SessionConversationTimeline } from "@/src/features/sessions/components/ConnectedModernSessionBodyTimeline/components/ConnectedSessionConversationTimeline/components/SessionConversationalView/components/SessionConversationTimeline/SessionConversationTimeline";
import { getSessionConversationEntries } from "@/src/features/sessions/components/ConnectedModernSessionBodyTimeline/components/ConnectedSessionConversationTimeline/fns/getSessionConversationEntries";
import { getSessionTranscriptThreads } from "@/src/features/sessions/components/ConnectedModernSessionBodyTimeline/components/ConnectedSessionConversationTimeline/fns/getSessionTranscriptThreads";
import { SessionTimelineInitialSelection } from "@/src/features/sessions/components/SessionTimelineInitialSelection/SessionTimelineInitialSelection";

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
  const results = useSessionTraceTranscripts({
    projectId,
    traces: traces.map((trace, index) => ({ trace, turnNumber: index + 1 })),
    activeTraceIds: new Set(
      enabled ? traces.slice(0, loadedTraceCount).map((trace) => trace.id) : [],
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
  const consumedInitialTraceIdsRef = useRef(new Set<string>());
  const initialTraceIndex = initialTraceId
    ? timelineItems.findIndex((item) => item.trace.id === initialTraceId)
    : -1;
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
  );
  const selectTimelineItem: typeof controller.onSelect = (...args) => {
    if (initialTraceId) consumedInitialTraceIdsRef.current.add(initialTraceId);
    controller.onSelect(...args);
  };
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

  const timelineTraces: ComponentProps<
    typeof SessionConversationTimeline
  >["traces"] = entries.map((entry) => {
    const trace = traces[entry.traceIndex]!;
    const result = results.get(trace.id);
    const state = (() => {
      if (!result || result.state === "loading")
        return { type: "loading" as const };
      if (result.state === "error") return { type: "error" as const };
      const { visibleThreads, hiddenThreadCount } = getSessionTranscriptThreads(
        result.transcript,
      );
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
  });

  if (tracesQuery.isError) {
    return (
      <div role="alert" className="p-3 text-sm">
        Could not load session messages.{" "}
        <Button
          text="Retry"
          variant="text"
          onClick={() => tracesQuery.refetch()}
        />
      </div>
    );
  }

  if (!tracesQuery.data)
    return (
      <div role="status" className="text-muted-foreground p-3 text-sm">
        Loading session messages…
      </div>
    );
  if (traces.length === 0)
    return (
      <div className="text-muted-foreground p-3 text-sm">
        This session has no messages.
      </div>
    );
  return (
    <ErrorBoundary
      key={sessionId}
      fallback={
        <div className="text-muted-foreground p-3 text-sm">
          Unprocessable content.
        </div>
      }
    >
      <SessionConversationTimeline
        traces={timelineTraces}
        controller={{ ...controller, onSelect: selectTimelineItem }}
      />
      {initialTraceId && initialTraceIndex >= 0 ? (
        <SessionTimelineInitialSelection
          key={initialTraceId}
          traceId={initialTraceId}
          index={initialTraceIndex}
          onSelect={selectTimelineItem}
          consumedTraceIds={consumedInitialTraceIdsRef}
        />
      ) : null}
    </ErrorBoundary>
  );
}
