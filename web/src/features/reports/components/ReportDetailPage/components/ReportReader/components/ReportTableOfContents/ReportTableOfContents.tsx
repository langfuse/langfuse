import {
  type MouseEvent,
  type RefObject,
  useEffect,
  useRef,
  useState,
} from "react";
import { ControlledHoverCard } from "@/src/components/design-system/ControlledHoverCard/ControlledHoverCard";
import { cn } from "@/src/utils/tailwind";
import { type ReportHeading } from "../../fns/extractReportHeadings";

type HeadingDepth = 0 | 1 | 2 | 3;

const ACTIVATION_OFFSET_PX = 96;
const SCROLL_MARGIN_TOP_PX = 24;
const SCROLL_LOCK_MS = 600;

const itemPaddingClasses = {
  0: "pl-3",
  1: "pl-5",
  2: "pl-7",
  3: "pl-9",
} as const satisfies Record<HeadingDepth, string>;

const gutterTickWidthClasses = {
  0: "w-4",
  1: "w-3",
  2: "w-2.5",
  3: "w-2",
} as const satisfies Record<HeadingDepth, string>;

function getHeadingDepth(level: number, minLevel: number): HeadingDepth {
  const depth = Math.min(Math.max(level - minLevel, 0), 3);
  if (depth === 0 || depth === 1 || depth === 2) return depth;
  return 3;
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
  const [gutterOpen, setGutterOpen] = useState(false);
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
    resizeObserver?.observe(container);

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
    closeGutter: boolean,
  ) => {
    event.preventDefault();
    const container = scrollContainerRef.current;
    const target = container
      ? container.querySelector<HTMLElement>(`[id="${headingId}"]`)
      : document.getElementById(headingId);
    if (!target) return;

    setActiveId(headingId);
    scrollLockUntilRef.current = Date.now() + SCROLL_LOCK_MS;
    if (closeGutter) {
      setGutterOpen(false);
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

  return (
    <aside className="sticky top-6 shrink-0 self-start">
      <div className="hidden max-h-[calc(100dvh-8rem)] w-52 overflow-y-auto px-4 @[70rem]/report:block">
        <TableOfContentsList
          headings={headings}
          minLevel={minLevel}
          activeId={effectiveActiveId}
          onSelect={(event, headingId) =>
            handleSelectHeading(event, headingId, false)
          }
        />
      </div>

      <div className="pr-2 sm:pr-3 @[70rem]/report:hidden">
        <ControlledHoverCard
          open={gutterOpen}
          onOpenChange={setGutterOpen}
          placement="left-start"
          sideOffset={8}
          openDelay={80}
          closeDelay={200}
          hideWhenDetached
          content={
            <div className="ph-no-capture max-h-[70vh] w-60 overflow-y-auto p-3">
              <TableOfContentsList
                headings={headings}
                minLevel={minLevel}
                activeId={effectiveActiveId}
                onSelect={(event, headingId) =>
                  handleSelectHeading(event, headingId, true)
                }
              />
            </div>
          }
        >
          {({ getTriggerProps }) => (
            <button
              type="button"
              aria-label="Table of contents"
              aria-expanded={gutterOpen}
              {...getTriggerProps()}
              className="group/toc-gutter hover:bg-accent/60 focus-visible:ring-ring flex flex-col items-end gap-2 rounded-md px-2 py-2.5 transition-colors focus-visible:ring-2 focus-visible:outline-hidden"
            >
              {headings.map((heading) => {
                const depth = getHeadingDepth(heading.level, minLevel);
                const isActive = heading.id === effectiveActiveId;
                return (
                  <span
                    key={heading.id}
                    aria-hidden="true"
                    className={cn(
                      "block h-0.5 rounded-full transition-colors",
                      gutterTickWidthClasses[depth],
                      isActive
                        ? "bg-foreground"
                        : "bg-muted-foreground/35 group-hover/toc-gutter:bg-muted-foreground/60",
                    )}
                  />
                );
              })}
            </button>
          )}
        </ControlledHoverCard>
      </div>
    </aside>
  );
}

function TableOfContentsList({
  headings,
  minLevel,
  activeId,
  onSelect,
}: {
  headings: ReportHeading[];
  minLevel: number;
  activeId: string | null;
  onSelect: (event: MouseEvent<HTMLAnchorElement>, headingId: string) => void;
}) {
  return (
    <nav aria-label="Table of contents">
      <p className="text-muted-foreground mb-2 text-xs font-bold">
        On this page
      </p>
      <ul className="border-border border-l">
        {headings.map((heading) => {
          const depth = getHeadingDepth(heading.level, minLevel);
          const isActive = heading.id === activeId;
          return (
            <li key={heading.id}>
              <a
                href={`#${heading.id}`}
                aria-current={isActive ? "location" : undefined}
                title={heading.text}
                onClick={(event) => onSelect(event, heading.id)}
                className={cn(
                  "focus-visible:ring-ring -ml-px block border-l-2 py-1 pr-2 text-xs leading-snug transition-colors focus-visible:ring-2 focus-visible:outline-hidden",
                  itemPaddingClasses[depth],
                  isActive
                    ? "border-foreground text-foreground font-bold"
                    : "text-muted-foreground hover:border-muted-foreground/40 hover:text-foreground border-transparent",
                )}
              >
                <span className="line-clamp-2">{heading.text}</span>
              </a>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
