import { type ComponentProps } from "react";
import { cn } from "@/src/utils/tailwind";
import { SessionConversationTimelineTrace } from "@/src/features/sessions/components/ConnectedModernSessionBodyTimeline/components/ConnectedSessionConversationTimeline/components/SessionConversationalView/components/SessionConversationTimeline/components/SessionConversationTimelineTrace/SessionConversationTimelineTrace";
import { type SessionConversationTimelineController } from "@/src/features/sessions/hooks/useSessionConversationTimelineController";
import styles from "./SessionConversationTimeline.module.css";

export type SessionConversationTimelineTraceItem = ComponentProps<
  typeof SessionConversationTimelineTrace
>;

export type SessionConversationTimelineProps =
  | { variant: "loading" }
  | {
      variant: "ready";
      traces: readonly SessionConversationTimelineTraceItem[];
      controller: SessionConversationTimelineController;
    };

export function SessionConversationTimeline(
  props: SessionConversationTimelineProps,
) {
  if (props.variant === "loading") return <TimelineLoading />;
  const { traces, controller } = props;
  const { feedRef, virtualItems, virtualizer } = controller;
  const isSingleTraceView =
    traces.length > 0 &&
    traces.every(({ variant }) => variant === "single-trace");
  const rows = isSingleTraceView
    ? traces.map((trace, index) => ({
        key: trace.itemId ?? trace.trace.id,
        index,
        start: 0,
      }))
    : virtualItems;

  return (
    <div
      ref={feedRef}
      aria-label="Session conversation timeline"
      className={`${styles.timeline} h-full min-h-0 overflow-y-auto [overflow-anchor:none]`}
    >
      <div
        className={isSingleTraceView ? "flex min-h-full flex-col" : undefined}
        style={
          isSingleTraceView
            ? undefined
            : {
                height: `${virtualizer.getTotalSize()}px`,
                width: "100%",
                position: "relative",
              }
        }
      >
        {rows.map((virtualItem) => {
          const traceProps = traces[virtualItem.index];
          if (!traceProps) return null;

          return (
            <div
              key={virtualItem.key}
              ref={isSingleTraceView ? undefined : virtualizer.measureElement}
              data-index={isSingleTraceView ? undefined : virtualItem.index}
              data-session-virtualizer-row={
                isSingleTraceView ? undefined : "modern"
              }
              className={isSingleTraceView ? "flex flex-1 flex-col" : undefined}
              style={
                isSingleTraceView
                  ? undefined
                  : {
                      position: "absolute",
                      top: virtualItem.start,
                      left: 0,
                      width: "100%",
                    }
              }
            >
              <div className={isSingleTraceView ? "flex-1" : undefined}>
                {(!traceProps.isCollapsed ||
                  traces.findIndex(
                    (item) => item.trace.id === traceProps.trace.id,
                  ) === virtualItem.index) && (
                  <SessionConversationTimelineTrace {...traceProps} />
                )}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

function TimelineLoading() {
  return (
    <div
      role="status"
      aria-label="Loading messages"
      className="flex flex-col gap-5 py-2"
    >
      <div className="flex items-center gap-2 py-1">
        <div className="bg-skeleton h-3.5 w-3.5 shrink-0 rounded-full" />
        <div className="bg-skeleton h-3 w-28 rounded-md" />
        <div className="bg-skeleton h-3 w-3 shrink-0 rounded-md" />
      </div>
      {(["user", "assistant"] as const).map((role) => (
        <div
          key={role}
          className={cn(
            "flex w-full",
            role === "user" ? "justify-end" : "justify-start",
          )}
        >
          <div
            className={cn(
              "bg-skeleton max-w-[min(85%,48rem)] rounded-2xl",
              role === "user" ? "h-20 w-3/5" : "h-24 w-4/5",
            )}
          />
        </div>
      ))}
      <div className="flex items-center gap-2 py-1">
        <div className="bg-skeleton h-3.5 w-3.5 shrink-0 rounded-full" />
        <div className="bg-skeleton h-3 w-24 rounded-md" />
        <div className="bg-skeleton h-3 w-3 shrink-0 rounded-md" />
      </div>
    </div>
  );
}
