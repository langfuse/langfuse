/* eslint-disable @repo/no-null-render */
import { Button, type ButtonProps } from "@/src/components/ui/button";
import { HeaderActionButton } from "@/src/components/HeaderActionButton";
import { Tooltip } from "@/src/components/design-system/Tooltip/Tooltip";
import {
  type ListEntry,
  useDetailPageLists,
} from "@/src/features/navigate-detail-pages/DetailPageListsProvider";
import { traceGroupedNeighbors } from "@/src/features/navigate-detail-pages/detailNavigationNeighbors";
import { usePostHogClientCapture } from "@/src/features/posthog-analytics/usePostHogClientCapture";
import { useReadPath } from "@/src/features/events/hooks/useReadPath";
import { cn } from "@/src/utils/tailwind";
import { ArrowDown, ArrowUp, ChevronLeft, ChevronRight } from "@langfuse/icons";
import { useRouter } from "next/router";
import { useCallback, useEffect, useRef, useState } from "react";

const SHORTCUT_PULSE_MS = 160;

function pathnameOf(path: string): string | undefined {
  try {
    const pathname = new URL(path, "http://langfuse.local").pathname;
    return pathname.length > 1 && pathname.endsWith("/")
      ? pathname.slice(0, -1)
      : pathname;
  } catch {
    return undefined;
  }
}

function neighborEntries(
  grouped: {
    previous: ListEntry | undefined;
    next: ListEntry | undefined;
  } | null,
  entries: ListEntry[],
  currentIndex: number,
) {
  if (grouped) return grouped;
  return {
    previous: currentIndex > 0 ? entries[currentIndex - 1] : undefined,
    next:
      currentIndex < entries.length - 1 ? entries[currentIndex + 1] : undefined,
  };
}

/**
 * A peek change only swaps the query. That skips the pages router's
 * `/_next/data` fetch, which is what a row click already does. A new
 * pathname is a full navigation and scrolls to the top.
 */
function navigationOptions(currentAsPath: string, href: string) {
  const currentPath = pathnameOf(currentAsPath);
  const nextPath = pathnameOf(href);
  const samePage =
    currentPath !== undefined &&
    nextPath !== undefined &&
    currentPath === nextPath;

  return { shallow: samePage, scroll: !samePage };
}

type ShortcutPulse = "previous" | "next" | null;

function isEarlierOrClosedPeek(dialog: Element, owningPeek: Element | null) {
  if (!dialog.hasAttribute("data-peek-content")) return false;
  if (dialog.getAttribute("data-state") === "closed") return true;
  return (
    owningPeek?.compareDocumentPosition(dialog) ===
    Node.DOCUMENT_POSITION_PRECEDING
  );
}

/** A dialog above this nav. Stacked peeks are portaled in opening order. */
function dialogOutsideNav(root: HTMLElement | null): boolean {
  if (typeof document === "undefined") return false;
  const owningPeek = root?.closest("[data-peek-content]") ?? null;
  const dialogs = document.querySelectorAll(
    '[role="dialog"]:not([aria-hidden="true"])',
  );
  for (const dialog of dialogs) {
    if (root && dialog.contains(root)) continue;
    if (isEarlierOrClosedPeek(dialog, owningPeek)) continue;
    return true;
  }
  return false;
}

type NavOrientation = "vertical" | "horizontal";

function useNavOrientation(orientation: NavOrientation) {
  if (orientation === "horizontal") {
    return {
      PreviousIcon: ChevronLeft,
      NextIcon: ChevronRight,
      previousLabel: "Previous sample",
      nextLabel: "Next sample",
    };
  }
  return {
    PreviousIcon: ArrowUp,
    NextIcon: ArrowDown,
    previousLabel: "Navigate up",
    nextLabel: "Navigate down",
  };
}

export const DetailPageNav = (props: {
  currentId: string;
  path: (entry: ListEntry) => string;
  listKey: string;
  onNavigate?: (entry: ListEntry) => void;
  /** Button size; defaults to the cva default. Pass "sm" to match icon-xs rows. */
  size?: ButtonProps["size"];
  /** Sample panels step left and right. Detail pages step up and down. */
  orientation?: NavOrientation;
  /**
   * Compact mode for header action rows: icon-only ghost arrows with the K/J
   * hint moved to the tooltip. Shortcuts still work.
   */
  compact?: boolean;
}) => {
  const {
    currentId,
    path,
    listKey,
    onNavigate,
    size,
    compact,
    orientation = "vertical",
  } = props;
  const { PreviousIcon, NextIcon, previousLabel, nextLabel } =
    useNavOrientation(orientation);
  const { detailPagelists } = useDetailPageLists();
  const entries = detailPagelists[listKey] ?? [];
  const [shortcutPulse, setShortcutPulse] = useState<ShortcutPulse>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const shortcutPulseTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(
    null,
  );

  const capture = usePostHogClientCapture();
  const { isV4 } = useReadPath();
  const router = useRouter();
  const currentIndex = entries.findIndex((entry) => entry.id === currentId);
  const groupedNeighbors = traceGroupedNeighbors(entries, currentId);
  const { previous: previousPageEntry, next: nextPageEntry } = neighborEntries(
    groupedNeighbors,
    entries,
    currentIndex,
  );
  const resolvedPreviousLabel = groupedNeighbors
    ? "Previous trace"
    : previousLabel;
  const resolvedNextLabel = groupedNeighbors ? "Next trace" : nextLabel;

  const navigateToEntry = useCallback(
    (
      entry: ListEntry,
      direction: "previous" | "next",
      method: "button" | "keyboard",
    ) => {
      // Single seam for both triggers so K/J navigation counts too (it
      // used to be button-only). `listKey` is a static list identifier and
      // `isPeek` distinguishes peek-header nav from full detail pages.
      capture("navigate_detail_pages:button_click_prev_or_next", {
        direction,
        method,
        listKey,
        isPeek: router.query.peek !== undefined,
        isV4,
      });

      if (onNavigate) {
        onNavigate(entry);
        return;
      }

      const href = path({
        id: encodeURIComponent(entry.id),
        params: entry.params,
      });
      router.push(href, undefined, navigationOptions(router.asPath, href));
    },
    [onNavigate, path, router, capture, listKey, isV4],
  );

  const pulseShortcut = useCallback(
    (direction: Exclude<ShortcutPulse, null>) => {
      if (shortcutPulseTimeoutRef.current) {
        clearTimeout(shortcutPulseTimeoutRef.current);
      }

      setShortcutPulse(direction);
      shortcutPulseTimeoutRef.current = setTimeout(() => {
        setShortcutPulse(null);
        shortcutPulseTimeoutRef.current = null;
      }, SHORTCUT_PULSE_MS);
    },
    [],
  );

  useEffect(() => {
    return () => {
      if (shortcutPulseTimeoutRef.current) {
        clearTimeout(shortcutPulseTimeoutRef.current);
      }
    };
  }, []);

  // keyboard shortcuts for buttons k and j
  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      // don't trigger keyboard shortcuts if the user is typing in an input
      if (
        event.target instanceof HTMLInputElement ||
        event.target instanceof HTMLTextAreaElement ||
        (event.target instanceof HTMLElement &&
          event.target.getAttribute("role") === "textbox")
      ) {
        return;
      }
      // don't trigger shortcuts if modifier keys are pressed (e.g., Cmd+K for universal search)
      if (event.metaKey || event.ctrlKey) {
        return;
      }
      // A dialog outside this nav owns the keyboard. The dialog that contains
      // the nav, such as a table peek, does not.
      if (dialogOutsideNav(rootRef.current)) return;

      if (event.key === "k" && previousPageEntry) {
        pulseShortcut("previous");
        navigateToEntry(previousPageEntry, "previous", "keyboard");
      } else if (event.key === "j" && nextPageEntry) {
        pulseShortcut("next");
        navigateToEntry(nextPageEntry, "next", "keyboard");
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [previousPageEntry, nextPageEntry, navigateToEntry, pulseShortcut]);

  if (entries.length > 1) {
    if (compact) {
      return (
        <div ref={rootRef} className="flex flex-row gap-1">
          <HeaderActionButton
            label={resolvedPreviousLabel}
            shortcut="K"
            icon={<PreviousIcon size="base" />}
            active={shortcutPulse === "previous"}
            disabled={!previousPageEntry}
            onClick={() => {
              if (previousPageEntry) {
                navigateToEntry(previousPageEntry, "previous", "button");
              }
            }}
          />
          <HeaderActionButton
            label={resolvedNextLabel}
            shortcut="J"
            icon={<NextIcon size="base" />}
            active={shortcutPulse === "next"}
            disabled={!nextPageEntry}
            onClick={() => {
              if (nextPageEntry) {
                navigateToEntry(nextPageEntry, "next", "button");
              }
            }}
          />
        </div>
      );
    }
    const buttonClassName = (active: boolean) =>
      cn(
        "px-2 transition-[background-color,border-color,box-shadow,color] duration-150",
        active && "border-primary/60 bg-accent/60 ring-primary/20 ring-2",
      );
    return (
      <div ref={rootRef} className="flex flex-row gap-1">
        <Tooltip label={resolvedPreviousLabel} shortcut={{ keys: ["K"] }}>
          {({ getTriggerProps }) => (
            <Button
              {...getTriggerProps()}
              aria-label={resolvedPreviousLabel}
              variant="outline"
              type="button"
              size={size}
              className={buttonClassName(shortcutPulse === "previous")}
              disabled={!previousPageEntry}
              onClick={() => {
                if (previousPageEntry) {
                  navigateToEntry(previousPageEntry, "previous", "button");
                }
              }}
            >
              <PreviousIcon size="base" color="default" />
            </Button>
          )}
        </Tooltip>

        <Tooltip label={resolvedNextLabel} shortcut={{ keys: ["J"] }}>
          {({ getTriggerProps }) => (
            <Button
              {...getTriggerProps()}
              aria-label={resolvedNextLabel}
              variant="outline"
              type="button"
              size={size}
              className={buttonClassName(shortcutPulse === "next")}
              disabled={!nextPageEntry}
              onClick={() => {
                if (nextPageEntry) {
                  navigateToEntry(nextPageEntry, "next", "button");
                }
              }}
            >
              <NextIcon size="base" color="default" />
            </Button>
          )}
        </Tooltip>
      </div>
    );
  }
  return null;
};
