import {
  type ComponentProps,
  useCallback,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { ArrowDown } from "@langfuse/icons";
import { Button } from "@/src/components/design-system/Button/Button";
import { SessionConversationTimelineTrace } from "@/src/features/sessions/components/ConnectedModernSessionBodyTimeline/components/ConnectedSessionConversationTimeline/components/SessionConversationalView/components/SessionConversationTimeline/components/SessionConversationTimelineTrace/SessionConversationTimelineTrace";
import { type SessionConversationTimelineController } from "@/src/features/sessions/hooks/useSessionConversationTimelineController";
import styles from "./SessionConversationTimeline.module.css";

const JUMP_TO_LATEST_THRESHOLD_PX = 50;

function isTimelineNearBottom(feed: HTMLDivElement) {
  if (feed.clientHeight <= 0) return true;
  return (
    feed.scrollHeight - feed.scrollTop - feed.clientHeight <=
    JUMP_TO_LATEST_THRESHOLD_PX
  );
}

export function SessionConversationTimeline({
  traces,
  controller,
}: {
  traces: readonly ComponentProps<typeof SessionConversationTimelineTrace>[];
  controller: SessionConversationTimelineController;
}) {
  const { feedRef, virtualItems, virtualizer, scrollToBottom } = controller;
  const contentRef = useRef<HTMLDivElement>(null);
  const isJumpingToLatestRef = useRef(false);
  const [isNearBottom, setIsNearBottom] = useState(true);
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

  const updateNearBottom = useCallback(() => {
    if (isJumpingToLatestRef.current) return;
    const feed = feedRef.current;
    if (!feed) return;
    setIsNearBottom(isTimelineNearBottom(feed));
  }, [feedRef]);

  useLayoutEffect(() => {
    updateNearBottom();
    const feed = feedRef.current;
    const content = contentRef.current;
    if (!feed || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(updateNearBottom);
    observer.observe(feed);
    if (content) observer.observe(content);
    return () => observer.disconnect();
  }, [feedRef, traces.length, updateNearBottom]);

  return (
    <div className="relative h-full min-h-0 w-full">
      <div
        ref={feedRef}
        tabIndex={-1}
        aria-label="Session conversation timeline"
        onScroll={updateNearBottom}
        className={`${styles.timeline} h-full min-h-0 overflow-y-auto outline-none [overflow-anchor:none]`}
      >
        <div
          ref={contentRef}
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
                className={
                  isSingleTraceView ? "flex flex-1 flex-col" : undefined
                }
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
      {traces.length > 0 && !isNearBottom && (
        <div className="pointer-events-none absolute inset-x-0 bottom-3 z-10 flex justify-center">
          <div className="bg-background pointer-events-auto rounded-md shadow-sm">
            <Button
              type="button"
              variant="outline"
              size="sm"
              icon={ArrowDown}
              text="Jump to latest"
              onClick={() => {
                feedRef.current?.focus({ preventScroll: true });
                isJumpingToLatestRef.current = true;
                setIsNearBottom(true);
                scrollToBottom({
                  virtualized: !isSingleTraceView,
                  onSettled: () => {
                    isJumpingToLatestRef.current = false;
                    updateNearBottom();
                  },
                });
              }}
            />
          </div>
        </div>
      )}
    </div>
  );
}

/** Placeholder for one trace's transcript while it loads. */
SessionConversationTimeline.TraceLoading =
  SessionConversationTimelineTrace.Loading;
