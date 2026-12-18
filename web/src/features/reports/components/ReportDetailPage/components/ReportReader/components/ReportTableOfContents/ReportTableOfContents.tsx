import {
  type FocusEvent,
  type KeyboardEvent,
  type MouseEvent,
  type RefObject,
  type WheelEvent,
  useEffect,
  useRef,
  useState,
} from "react";
import { cn } from "@/src/utils/tailwind";
import { type ReportHeading } from "../../fns/extractReportHeadings";

type HeadingDepth = 0 | 1 | 2 | 3 | 4;

const ACTIVATION_OFFSET_PX = 96;
const SCROLL_MARGIN_TOP_PX = 24;
const SCROLL_LOCK_MS = 600;

const barWidthClasses = {
  0: "w-4",
  1: "w-3",
  2: "w-2.5",
  3: "w-2",
  4: "w-1.5",
} as const satisfies Record<HeadingDepth, string>;

function getDockRowScaleClass(index: number, hoveredIndex: number | null) {
  if (hoveredIndex === null) return "scale-100";
  const distance = Math.abs(index - hoveredIndex);
  if (distance === 0) return "scale-[1.08]";
  if (distance === 1) return "scale-[1.04]";
  return "scale-100";
}

function getDockBarScaleClass(index: number, hoveredIndex: number | null) {
  if (hoveredIndex === null) return "scale-100";
  const distance = Math.abs(index - hoveredIndex);
  if (distance === 0) return "scale-x-125 scale-y-[1.35]";
  if (distance === 1) return "scale-x-110";
  return "scale-100";
}

function getItemToneClass(isActive: boolean, isDirectlyHovered: boolean) {
  if (isActive || isDirectlyHovered) return "text-foreground";
  return "text-muted-foreground hover:text-foreground";
}

function getBarToneClass(
  isActive: boolean,
  isDirectlyHovered: boolean,
  isNeighbor: boolean,
) {
  if (isActive || isDirectlyHovered) return "bg-foreground";
  if (isNeighbor) return "bg-muted-foreground/65";
  return "bg-muted-foreground/35 group-hover/toc-item:bg-foreground";
}

function isPlainLeftClick(event: MouseEvent<HTMLAnchorElement>) {
  return (
    event.button === 0 &&
    !event.metaKey &&
    !event.ctrlKey &&
    !event.shiftKey &&
    !event.altKey
  );
}

function getHeadingDepth(level: number, minLevel: number): HeadingDepth {
  const depth = Math.min(Math.max(level - minLevel, 0), 4);
  if (depth === 0 || depth === 1 || depth === 2 || depth === 3) return depth;
  return 4;
}

function findActiveHeadingId(
  container: HTMLElement,
  headings: ReportHeading[],
): string | null {
  if (headings.length === 0) return null;

  const isScrollable = container.scrollHeight > container.clientHeight + 2;
  const isAtBottom =
    isScrollable &&
    container.scrollTop + container.clientHeight >= container.scrollHeight - 2;
  if (isAtBottom) {
    return headings[headings.length - 1].id;
  }

  const containerTop = container.getBoundingClientRect().top;
  let activeId = headings[0].id;
  for (const heading of headings) {
    const element = container.querySelector<HTMLElement>(
      `[id="${heading.id}"]`,
    );
    if (!element) continue;
    if (
      element.getBoundingClientRect().top - containerTop <=
      ACTIVATION_OFFSET_PX
    ) {
      activeId = heading.id;
    } else {
      break;
    }
  }
  return activeId;
}

export function ReportTableOfContents({
  headings,
  scrollContainerRef,
}: {
  headings: ReportHeading[];
  scrollContainerRef: RefObject<HTMLElement | null>;
}) {
  const [activeId, setActiveId] = useState<string | null>(
    headings[0]?.id ?? null,
  );
  const [isHovered, setIsHovered] = useState(false);
  const [isKeyboardFocused, setIsKeyboardFocused] = useState(false);
  const [hoveredIndex, setHoveredIndex] = useState<number | null>(null);
  const isExpanded = isHovered || isKeyboardFocused;
  const scrollLockUntilRef = useRef(0);

  const effectiveActiveId = headings.some((heading) => heading.id === activeId)
    ? activeId
    : (headings[0]?.id ?? null);
  const minLevel = Math.min(...headings.map((heading) => heading.level));

  useEffect(() => {
    const container = scrollContainerRef.current;
    if (!container || headings.length === 0) return;

    let frameId: number | null = null;
    const syncActiveHeading = () => {
      if (Date.now() < scrollLockUntilRef.current) return;
      const nextActiveId = findActiveHeadingId(container, headings);
      if (nextActiveId !== null) {
        setActiveId((current) =>
          current === nextActiveId ? current : nextActiveId,
        );
      }
    };

    const scheduleSync = () => {
      if (frameId !== null) return;
      frameId = window.requestAnimationFrame(() => {
        frameId = null;
        syncActiveHeading();
      });
    };

    const releaseScrollLock = () => {
      scrollLockUntilRef.current = 0;
    };

    syncActiveHeading();
    container.addEventListener("scroll", scheduleSync, { passive: true });
    container.addEventListener("wheel", releaseScrollLock, { passive: true });
    container.addEventListener("touchstart", releaseScrollLock, {
      passive: true,
    });
    container.addEventListener("pointerdown", releaseScrollLock, {
      passive: true,
    });

    const resizeObserver =
      typeof ResizeObserver !== "undefined"
        ? new ResizeObserver(scheduleSync)
        : null;
    if (resizeObserver) {
      resizeObserver.observe(container);
      for (const child of Array.from(container.children)) {
        resizeObserver.observe(child);
      }
    }

    return () => {
      if (frameId !== null) window.cancelAnimationFrame(frameId);
      container.removeEventListener("scroll", scheduleSync);
      container.removeEventListener("wheel", releaseScrollLock);
      container.removeEventListener("touchstart", releaseScrollLock);
      container.removeEventListener("pointerdown", releaseScrollLock);
      resizeObserver?.disconnect();
    };
  }, [headings, scrollContainerRef]);

  const handleSelectHeading = (
    event: MouseEvent<HTMLAnchorElement>,
    headingId: string,
  ) => {
    if (!isPlainLeftClick(event)) return;
    event.preventDefault();
    const container = scrollContainerRef.current;
    const target = container
      ? container.querySelector<HTMLElement>(`[id="${headingId}"]`)
      : document.getElementById(headingId);
    if (!target) return;

    setActiveId(headingId);
    scrollLockUntilRef.current = Date.now() + SCROLL_LOCK_MS;

    if (
      typeof window !== "undefined" &&
      window.location.hash !== `#${headingId}`
    ) {
      const nextUrl = `${window.location.pathname}${window.location.search}#${headingId}`;
      window.history.replaceState(window.history.state, "", nextUrl);
    }

    const prefersReducedMotion =
      typeof window !== "undefined" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const behavior = prefersReducedMotion ? "auto" : "smooth";

    if (container) {
      const containerRect = container.getBoundingClientRect();
      const targetRect = target.getBoundingClientRect();
      const nextTop =
        container.scrollTop +
        (targetRect.top - containerRect.top) -
        SCROLL_MARGIN_TOP_PX;
      container.scrollTo({
        top: Math.max(0, nextTop),
        behavior,
      });
    } else {
      target.scrollIntoView({ behavior, block: "start" });
    }
  };

  const handleFocus = (event: FocusEvent<HTMLElement>) => {
    if (event.target.matches(":focus-visible")) {
      setIsKeyboardFocused(true);
    }
  };

  const handleBlur = (event: FocusEvent<HTMLElement>) => {
    if (!event.currentTarget.contains(event.relatedTarget)) {
      setIsKeyboardFocused(false);
      setHoveredIndex(null);
    }
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    if (event.key === "Escape") {
      setIsHovered(false);
      setIsKeyboardFocused(false);
      setHoveredIndex(null);
    }
  };

  const handleWheel = (event: WheelEvent<HTMLElement>) => {
    const container = scrollContainerRef.current;
    if (!container) return;
    const nav = event.currentTarget;
    const navCanScroll = nav.scrollHeight > nav.clientHeight + 1;
    if (navCanScroll) {
      const scrollingDown = event.deltaY > 0;
      const atBottom = nav.scrollTop + nav.clientHeight >= nav.scrollHeight - 1;
      const atTop = nav.scrollTop <= 0;
      if ((scrollingDown && !atBottom) || (!scrollingDown && !atTop)) {
        return;
      }
    }
    container.scrollTop += event.deltaY;
  };

  return (
    <aside className="pointer-events-none absolute inset-y-0 right-0 z-10 hidden flex-col items-end py-4 pr-2 before:min-h-0 before:flex-1 before:content-[''] after:min-h-0 after:flex-[2] after:content-[''] @[32rem]/report:flex">
      <nav
        aria-label="Table of contents"
        onMouseEnter={() => setIsHovered(true)}
        onMouseLeave={() => {
          setIsHovered(false);
          setHoveredIndex(null);
        }}
        onFocus={handleFocus}
        onBlur={handleBlur}
        onKeyDown={handleKeyDown}
        onWheel={handleWheel}
        className={cn(
          "pointer-events-auto min-h-0 overflow-y-auto rounded-lg border pr-3.5 transition-[background-color,border-color,padding,box-shadow] duration-150 ease-out motion-reduce:transition-none",
          isExpanded
            ? "bg-popover/95 border-border/80 py-3.5 pl-6 shadow-md backdrop-blur-sm"
            : "border-transparent bg-transparent py-2 pl-2",
        )}
      >
        <ul
          className={cn(
            "flex flex-col items-end transition-[gap] duration-150 ease-out motion-reduce:transition-none",
            isExpanded ? "gap-2.5" : "gap-0",
          )}
        >
          {headings.map((heading, index) => {
            const depth = getHeadingDepth(heading.level, minLevel);
            const isActive = heading.id === effectiveActiveId;
            const distance =
              hoveredIndex === null ? null : Math.abs(index - hoveredIndex);
            const isNeighbor = distance === 1;
            const isDirectlyHovered = distance === 0;
            return (
              <li key={heading.id}>
                <a
                  href={`#${heading.id}`}
                  aria-current={isActive ? "location" : undefined}
                  onMouseEnter={() => setHoveredIndex(index)}
                  onFocus={(event) => {
                    if (event.currentTarget.matches(":focus-visible")) {
                      setHoveredIndex(index);
                    }
                  }}
                  onClick={(event) => handleSelectHeading(event, heading.id)}
                  className={cn(
                    "group/toc-item focus-visible:ring-ring flex origin-right items-center justify-end gap-2.5 rounded-sm px-1 transition-[transform,height] duration-150 ease-out focus-visible:ring-2 focus-visible:outline-hidden motion-reduce:transform-none motion-reduce:transition-none",
                    isExpanded ? "h-5" : "h-3.5",
                    getDockRowScaleClass(index, hoveredIndex),
                    getItemToneClass(isActive, isDirectlyHovered),
                  )}
                >
                  <span
                    title={heading.text}
                    className={cn(
                      "max-w-48 truncate py-0.5 text-[11px] leading-normal transition-opacity duration-150 motion-reduce:transition-none",
                      isExpanded ? "opacity-100" : "sr-only",
                    )}
                  >
                    {heading.text}
                  </span>
                  <span
                    aria-hidden="true"
                    className={cn(
                      "block h-0.5 shrink-0 origin-right rounded-full transition-[transform,background-color] duration-150 ease-out motion-reduce:transform-none motion-reduce:transition-none",
                      barWidthClasses[depth],
                      getDockBarScaleClass(index, hoveredIndex),
                      getBarToneClass(isActive, isDirectlyHovered, isNeighbor),
                    )}
                  />
                </a>
              </li>
            );
          })}
        </ul>
      </nav>
    </aside>
  );
}
