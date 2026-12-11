import { useEffect, useRef, type ReactNode } from "react";
import Link, { type LinkProps } from "next/link";
import { ChevronLeft, ChevronRight } from "@langfuse/icons";
import { Tooltip } from "@/src/components/design-system/Tooltip/Tooltip";
import { Button } from "@/src/components/ui/button";
import { SessionTraceTrack } from "../SessionTraceTrack/SessionTraceTrack";
import {
  sessionContainsTrace,
  type SessionTraceSpan,
} from "./sessionTraceProgress";

export function SessionTraceNavigationBar({
  position,
  total,
  currentTraceId,
  timeline,
  onSelectTrace,
  onPrevious,
  onNext,
  previousHref,
  nextHref,
  previousShallow,
  nextShallow,
}: {
  position: number;
  total: number;
  currentTraceId: string;
  timeline: readonly SessionTraceSpan[];
  onSelectTrace?: (traceId: string) => void;
  onPrevious?: () => void;
  onNext?: () => void;
  previousHref?: LinkProps["href"];
  nextHref?: LinkProps["href"];
  previousShallow?: boolean;
  nextShallow?: boolean;
}) {
  const rootRef = useRef<HTMLDivElement>(null);
  useSessionTraceNavigationKeys({ rootRef, onPrevious, onNext });
  const showTrack = sessionContainsTrace(timeline, currentTraceId);

  return (
    <div
      ref={rootRef}
      className="@container/sessionnav flex min-w-0 flex-1 items-center justify-end gap-3"
    >
      {/* Same line box as a tab label, lifted by the tab underline, so both share a baseline. */}
      <span className="text-muted-foreground hidden shrink-0 pb-0.5 text-sm leading-normal whitespace-nowrap tabular-nums @3xs/sessionnav:inline">
        {position}/{total} in this session
      </span>
      {showTrack ? (
        <div className="hidden max-w-xs min-w-0 flex-1 @sm/sessionnav:flex">
          <SessionTraceTrack
            traces={timeline.map((span) => ({
              id: span.id,
              name: span.name,
              start: span.startMs,
              end: span.endMs,
            }))}
            activeIndex={timeline.findIndex(
              (span) => span.id === currentTraceId,
            )}
            onSelect={
              onSelectTrace
                ? (index) => {
                    const trace = timeline[index];
                    if (trace) onSelectTrace(trace.id);
                  }
                : undefined
            }
          />
        </div>
      ) : null}
      <div className="flex shrink-0 items-center gap-0.5">
        <SessionArrow
          label="Previous trace in session"
          shortcut="ArrowLeft"
          icon={<ChevronLeft size="sm" />}
          href={previousHref}
          shallow={previousShallow}
          onClick={onPrevious}
        />
        <SessionArrow
          label="Next trace in session"
          shortcut="ArrowRight"
          icon={<ChevronRight size="sm" />}
          href={nextHref}
          shallow={nextShallow}
          onClick={onNext}
        />
      </div>
    </div>
  );
}

function SessionArrow({
  label,
  shortcut,
  icon,
  href,
  shallow,
  onClick,
}: {
  label: string;
  shortcut: "ArrowLeft" | "ArrowRight";
  icon: ReactNode;
  href?: LinkProps["href"];
  shallow?: boolean;
  onClick?: () => void;
}) {
  const className =
    "text-foreground-secondary hover:text-foreground-secondary h-6 w-6";
  return (
    <Tooltip label={label} shortcut={{ keys: [shortcut] }}>
      {({ getTriggerProps }) =>
        href ? (
          <Button asChild variant="ghost" size="icon" className={className}>
            <Link
              href={href}
              shallow={shallow}
              aria-label={label}
              {...getTriggerProps()}
            >
              {icon}
            </Link>
          </Button>
        ) : (
          <Button
            variant="ghost"
            size="icon"
            aria-label={label}
            disabled={!onClick}
            className={className}
            {...getTriggerProps({ onClick })}
          >
            {icon}
          </Button>
        )
      }
    </Tooltip>
  );
}

function useSessionTraceNavigationKeys({
  rootRef,
  onPrevious,
  onNext,
}: {
  rootRef: { current: HTMLElement | null };
  onPrevious?: () => void;
  onNext?: () => void;
}) {
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      // A focused control that uses the arrow keys, such as a tab, has handled the event.
      if (event.defaultPrevented) return;
      if (event.shiftKey || event.metaKey || event.ctrlKey || event.altKey) {
        return;
      }
      if (ownsArrowKeys(event.target) || foreignDialogOpen(rootRef.current)) {
        return;
      }
      if (event.key === "ArrowLeft" && onPrevious) {
        event.preventDefault();
        onPrevious();
      } else if (event.key === "ArrowRight" && onNext) {
        event.preventDefault();
        onNext();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onNext, onPrevious, rootRef]);
}

/** Typing, media seeking and sideways scrolling keep the arrow keys. */
function ownsArrowKeys(target: EventTarget | null) {
  if (!(target instanceof HTMLElement)) return false;
  if (
    target instanceof HTMLInputElement ||
    target instanceof HTMLTextAreaElement ||
    target instanceof HTMLSelectElement ||
    target instanceof HTMLMediaElement ||
    target.isContentEditable ||
    target.getAttribute("role") === "textbox"
  ) {
    return true;
  }
  for (
    let element: HTMLElement | null = target;
    element && element !== document.body;
    element = element.parentElement
  ) {
    if (
      element.scrollWidth > element.clientWidth + 1 &&
      /auto|scroll/.test(getComputedStyle(element).overflowX)
    ) {
      return true;
    }
  }
  return false;
}

function foreignDialogOpen(root: HTMLElement | null) {
  const dialogs = document.querySelectorAll('[role="dialog"]');
  for (const dialog of dialogs) {
    if (dialog.getAttribute("aria-hidden") === "true") continue;
    if (dialog.getAttribute("data-state") === "closed") continue;
    if (root && dialog.contains(root)) continue;
    return true;
  }
  return false;
}
