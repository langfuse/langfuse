/* eslint-disable boundaries/dependencies -- TODO: component privacy */
import { useState, type ComponentProps, type MouseEvent } from "react";
import { useRouter } from "next/router";
import { StringParam, useQueryParam } from "use-query-params";
import { ErrorBoundary } from "@sentry/nextjs";
import { GitBranch } from "@langfuse/icons";
import { InlineButton } from "@/src/components/design-system/InlineButton/InlineButton";
import { Tabs } from "@/src/components/design-system/Tabs/Tabs";
import { useSelection } from "@/src/features/traces/contexts/SelectionProvider";
import {
  useTraceData,
  useSingleTraceData,
} from "@/src/features/traces/contexts/TraceDataProvider";
import {
  useTraceMessagesNavigation,
  type TraceMessagesNeighbor,
} from "./hooks/useTraceMessagesNavigation";
import { useTraceMessagesTranscript } from "./hooks/useTraceMessagesTranscript";
// TODO: Before TraceMessagesView leaves internal preview, rename the components
// shared by session and trace views and move them to a common location.
import {
  SessionConversationTimeline,
  type SessionConversationTimelineTraceItem,
} from "@/src/features/sessions/components/ConnectedModernSessionBodyTimeline/components/ConnectedSessionConversationTimeline/components/SessionConversationalView/components/SessionConversationTimeline/SessionConversationTimeline";
import { getSessionConversationEntries } from "@/src/features/sessions/components/ConnectedModernSessionBodyTimeline/components/ConnectedSessionConversationTimeline/fns/getSessionConversationEntries";
import { useSessionConversationTimelineController } from "@/src/features/sessions/hooks/useSessionConversationTimelineController";
import { getSessionTranscriptThreads } from "@/src/features/sessions/components/ConnectedModernSessionBodyTimeline/components/ConnectedSessionConversationTimeline/fns/getSessionTranscriptThreads";
import { ConnectedSessionMessagesView } from "../ConnectedSessionMessagesView/ConnectedSessionMessagesView";
import { SessionTraceNavigationBar } from "./components/SessionTraceNavigationBar/SessionTraceNavigationBar";
import { useTracePresentation } from "@/src/features/traces/contexts/TracePresentationProvider";

function transcriptMessagesFrameClassName(embedded: boolean) {
  return embedded
    ? "flex min-h-0 flex-1 flex-col gap-3 px-3 pt-2"
    : "flex min-h-0 flex-1 flex-col gap-3 p-4";
}

export function TraceMessagesView(
  props:
    | { variant: "loading" }
    | {
        variant: "ready";
        onOpenObservation: (traceId: string, observationId: string) => void;
      },
) {
  if (props.variant === "loading") {
    return (
      <div className="flex h-full min-h-0 w-full flex-col">
        <div className={transcriptMessagesFrameClassName(true)}>
          <SessionConversationTimeline
            variant="loading"
            surface="single-trace"
          />
        </div>
      </div>
    );
  }
  return <ReadyTraceMessagesView onOpenObservation={props.onOpenObservation} />;
}

function ReadyTraceMessagesView({
  onOpenObservation,
}: {
  onOpenObservation: (traceId: string, observationId: string) => void;
}) {
  const { projectId, scope, isPlaceholderData } = useTraceData();
  if (scope.type === "session") {
    return (
      <ConnectedSessionMessagesView
        key={`${projectId}:${scope.sessionId}`}
        projectId={projectId}
        sessionId={scope.sessionId}
        enabled={!isPlaceholderData}
      />
    );
  }
  return <SingleTraceMessagesView onOpenObservation={onOpenObservation} />;
}

function SingleTraceMessagesView({
  onOpenObservation,
}: {
  onOpenObservation: (traceId: string, observationId: string) => void;
}) {
  const { trace, isPlaceholderData } = useSingleTraceData();
  const { selectNode } = useSelection();
  const [, setTraceView] = useQueryParam("traceView", StringParam);
  const { isEmbedded } = useTracePresentation();
  const { messageTrace } = useTraceMessagesNavigation();
  const { data, state } = useTraceMessagesTranscript(
    {
      context: "other",
      projectId: trace.projectId,
      traceId: messageTrace.id,
      timestamp: messageTrace.timestamp,
    },
    isPlaceholderData,
  );

  return (
    <ErrorBoundary
      key={trace.id}
      fallback={
        <div className="text-muted-foreground p-3 text-sm">
          Unprocessable content.
        </div>
      }
    >
      <TranscriptMessagesView
        source={messageTrace}
        transcript={data?.transcript}
        state={state}
        cutoff={Boolean(data?.cutoff)}
        embedded={isEmbedded}
        onOpenTrace={() => {
          setTraceView(undefined, "pushIn");
          selectNode(null);
        }}
        onOpenObservation={(observationId) => {
          onOpenObservation(messageTrace.id, observationId);
        }}
      />
    </ErrorBoundary>
  );
}

/**
 * One transcript as a message timeline, headed by its trace. Without a trace
 * (`threadLabels`, e.g. a session's transcript) each thread is labeled
 * instead.
 */
function TranscriptMessagesView({
  source,
  transcript,
  state,
  cutoff = false,
  embedded,
  threadLabels = false,
  onOpenTrace,
  onOpenObservation,
}: {
  source: { id: string; name: string | null };
  transcript: Parameters<
    typeof getSessionConversationEntries
  >[0][number]["transcript"];
  state: SessionConversationTimelineTraceItem["state"];
  cutoff?: boolean;
  embedded: boolean;
  threadLabels?: boolean;
  onOpenTrace?: () => void;
  onOpenObservation?: (observationId: string) => void;
}) {
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const includeNestedThreads = expandedId === source.id;
  const { hiddenThreadCount } = getSessionTranscriptThreads(
    transcript ?? null,
    includeNestedThreads,
  );
  const entries = getSessionConversationEntries(
    [{ trace: source, transcript }],
    includeNestedThreads,
  );
  const traces: SessionConversationTimelineTraceItem[] = entries.map(
    (entry) => ({
      ...entry,
      trace: threadLabels
        ? { id: source.id, name: `Thread ${entry.threadNumber ?? 1}` }
        : source,
      displayNumber: threadLabels
        ? String(entry.threadNumber ?? 1)
        : entry.displayNumber,
      turnNumber: 1,
      variant: "single-trace",
      includeNestedThreads,
      state,
      onOpenTrace,
      onOpenObservation,
      scrollTarget: null,
    }),
  );
  const controller = useSessionConversationTimelineController(traces);

  return (
    <div className="flex h-full min-h-0 w-full flex-col">
      <div className={transcriptMessagesFrameClassName(embedded)}>
        {state.type === "transcript" && hiddenThreadCount > 0 && (
          <HiddenThreadsDivider
            count={hiddenThreadCount}
            onShow={() => setExpandedId(source.id)}
          />
        )}
        {cutoff && (!transcript || entries.length <= 1) && (
          <div className="text-muted-foreground text-sm">
            This trace exceeds the observation cap. Later observations are not
            part of the transcript.
          </div>
        )}
        <SessionConversationTimeline
          variant="ready"
          traces={traces}
          controller={controller}
        />
      </div>
    </div>
  );
}

function TraceViewTabBar({
  label,
  tabs,
  sessionNavigation: showSessionNavigation,
}: {
  label: string;
  tabs: (Pick<ComponentProps<typeof Tabs.Trigger>, "disabled"> & {
    value: string;
    label: string;
  })[];
  sessionNavigation: boolean;
}) {
  const router = useRouter();
  const { sessionNavigation, inSession } = useTraceMessagesNavigation({
    enabled: showSessionNavigation,
  });
  return (
    <div className="border-section flex shrink-0 items-center border-b pr-2">
      {/* The list fills its parent, so this wrapper keeps it as wide as its tabs. */}
      <div
        className="shrink-0"
        onClick={inSession ? releasePointerFocus : undefined}
      >
        <Tabs.List variant="underline" divider="none" aria-label={label}>
          {tabs.map((tab) => (
            <Tabs.Trigger key={tab.value} {...tab} />
          ))}
        </Tabs.List>
      </div>
      {showSessionNavigation && sessionNavigation ? (
        <div className="flex min-w-0 flex-1 items-center justify-end pl-6">
          <SessionTraceNavigationBar
            position={sessionNavigation.position}
            total={sessionNavigation.total}
            currentTraceId={sessionNavigation.currentTraceId}
            timeline={sessionNavigation.timeline}
            onSelectTrace={(traceId) => {
              const selected = sessionNavigation.timeline.find(
                (span) => span.id === traceId,
              );
              openNeighbor(router, selected?.link)?.();
            }}
            onPrevious={openNeighbor(router, sessionNavigation.previous)}
            onNext={openNeighbor(router, sessionNavigation.next)}
            previousHref={sessionNavigation.previous?.href}
            nextHref={sessionNavigation.next?.href}
            previousShallow={sessionNavigation.previous?.shallow}
            nextShallow={sessionNavigation.next?.shallow}
          />
        </div>
      ) : null}
    </div>
  );
}

/** In a session, a tab clicked with the pointer gives up focus, so the arrow keys step through the session, not the tabs. */
function releasePointerFocus(event: MouseEvent<HTMLElement>) {
  const focused = document.activeElement;
  if (
    event.detail > 0 &&
    focused instanceof HTMLElement &&
    event.currentTarget.contains(focused)
  ) {
    focused.blur();
  }
}

function openNeighbor(
  router: ReturnType<typeof useRouter>,
  neighbor: TraceMessagesNeighbor | undefined,
) {
  if (!neighbor) return undefined;
  return () => {
    router
      .push(neighbor.href, undefined, { shallow: neighbor.shallow })
      .catch(() => undefined);
  };
}

function HiddenThreadsDivider({
  count,
  onShow,
}: {
  count: number;
  onShow: () => void;
}) {
  const label = `${count} nested ${count === 1 ? "thread" : "threads"} hidden`;
  return (
    <div
      role="group"
      aria-label={label}
      className="text-muted-foreground flex shrink-0 items-center gap-3 pb-6 text-xs"
    >
      <div className="border-border min-w-0 flex-1 border-t border-dashed" />
      <span className="flex items-center gap-1.5">
        <GitBranch size="sm" aria-hidden="true" />
        {label}
      </span>
      <span aria-hidden="true">·</span>
      <InlineButton text="Show" onClick={onShow} />
      <div className="border-border min-w-0 flex-1 border-t border-dashed" />
    </div>
  );
}

/** The trace view tabs; the row can also step through the traces of the session. */
TraceMessagesView.TabBar = TraceViewTabBar;
/** A transcript the caller loaded, outside the trace view's data providers. */
TraceMessagesView.Transcript = TranscriptMessagesView;
