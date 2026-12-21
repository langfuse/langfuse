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
import { Sparkles, Terminal, type IconComponent } from "@langfuse/icons";
import { cn } from "@/src/utils/tailwind";
import { assertUnreachable } from "@/src/utils/types";
import {
  type ReportTocCtaItem,
  type ReportTocItem,
} from "../../fns/extractReportTocItems";

type HeadingDepth = 0 | 1 | 2 | 3 | 4;

type PreviewState = {
  index: number;
  topPx: number;
};

const ACTIVATION_OFFSET_PX = 96;
const SCROLL_MARGIN_TOP_PX = 24;
const SCROLL_LOCK_MS = 600;
const CTA_BASE_BAR_WIDTH_PX = 10;

const headingBaseBarWidthPx = {
  0: 8,
  1: 6,
  2: 5,
  3: 4,
  4: 4,
} as const satisfies Record<HeadingDepth, number>;

const fisheyeBoostPx = [8, 5, 2, 1] as const;

const ctaActionMeta = {
  halo: { label: "Ask Halo", icon: Sparkles },
  coding_agent: { label: "Coding agent", icon: Terminal },
} as const satisfies Record<
  ReportTocCtaItem["actionKind"],
  { label: string; icon: IconComponent }
>;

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

function getBarWidthPx(
  item: ReportTocItem,
  minHeadingLevel: number,
  index: number,
  previewIndex: number | null,
): number {
  const baseWidth =
    item.kind === "cta"
      ? CTA_BASE_BAR_WIDTH_PX
      : headingBaseBarWidthPx[getHeadingDepth(item.level, minHeadingLevel)];
  if (previewIndex === null) return baseWidth;
  const distance = Math.abs(index - previewIndex);
  const boost = fisheyeBoostPx[distance] ?? 0;
  return baseWidth + boost;
}

function getBarColorClass(
  item: ReportTocItem,
  isActive: boolean,
  isPreviewed: boolean,
): string {
  if (item.kind === "cta") {
    return isActive || isPreviewed
      ? "bg-primary-accent shadow-[0_0_7px_hsl(var(--primary-accent)/0.55)]"
      : "bg-primary-accent/80 shadow-[0_0_5px_hsl(var(--primary-accent)/0.35)] group-hover/toc-item:bg-primary-accent group-focus-visible/toc-item:bg-primary-accent";
  }
  if (item.kind === "heading") {
    return isActive || isPreviewed
      ? "bg-foreground"
      : "bg-muted-foreground/35 group-hover/toc-item:bg-foreground group-focus-visible/toc-item:bg-foreground";
  }
  return assertUnreachable(item);
}

function findElementById(
  container: HTMLElement,
  id: string,
): HTMLElement | null {
  const escapedId = id.replace(/["\\]/g, "\\$&");
  return container.querySelector<HTMLElement>(`[id="${escapedId}"]`);
}

function findActiveItemId(
  container: HTMLElement,
  items: ReportTocItem[],
): string | null {
  if (items.length === 0) return null;

  const isScrollable = container.scrollHeight > container.clientHeight + 2;
  const isAtBottom =
    isScrollable &&
    container.scrollTop + container.clientHeight >= container.scrollHeight - 2;
  if (isAtBottom) {
    return items[items.length - 1].id;
  }

  const containerTop = container.getBoundingClientRect().top;
  let activeId = items[0].id;
  for (const item of items) {
    const element = findElementById(container, item.id);
    if (!element) continue;
    if (
      element.getBoundingClientRect().top - containerTop <=
      ACTIVATION_OFFSET_PX
    ) {
      activeId = item.id;
    } else {
      break;
    }
  }
  return activeId;
}

function CtaPreviewBadge({
  actionKind,
}: {
  actionKind: ReportTocCtaItem["actionKind"];
}) {
  const { label, icon: Icon } = ctaActionMeta[actionKind];
  return (
    <span className="text-primary-accent mb-1 inline-flex items-center gap-1 text-[11px] leading-none font-bold">
      <Icon size="sm" aria-hidden="true" />
      <span>{label}</span>
    </span>
  );
}

export function ReportTableOfContents({
  items,
  scrollContainerRef,
}: {
  items: ReportTocItem[];
  scrollContainerRef: RefObject<HTMLElement | null>;
}) {
  const [activeId, setActiveId] = useState<string | null>(items[0]?.id ?? null);
  const [preview, setPreview] = useState<PreviewState | null>(null);
  const wrapperRef = useRef<HTMLDivElement>(null);
  const scrollLockUntilRef = useRef(0);

  const effectiveActiveId = items.some((item) => item.id === activeId)
    ? activeId
    : (items[0]?.id ?? null);
  const headingLevels = items
    .filter((item) => item.kind === "heading")
    .map((item) => item.level);
  const minHeadingLevel =
    headingLevels.length > 0 ? Math.min(...headingLevels) : 1;
  const previewedItem =
    preview !== null && preview.index < items.length
      ? items[preview.index]
      : null;

  useEffect(() => {
    const container = scrollContainerRef.current;
    if (!container || items.length === 0) return;

    let frameId: number | null = null;
    const syncActiveItem = () => {
      if (Date.now() < scrollLockUntilRef.current) return;
      const nextActiveId = findActiveItemId(container, items);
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
        syncActiveItem();
      });
    };

    const releaseScrollLock = () => {
      scrollLockUntilRef.current = 0;
    };

    syncActiveItem();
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
  }, [items, scrollContainerRef]);

  const updatePreviewForAnchor = (index: number, anchor: HTMLAnchorElement) => {
    const wrapper = wrapperRef.current;
    const topPx = wrapper
      ? anchor.getBoundingClientRect().top -
        wrapper.getBoundingClientRect().top +
        anchor.getBoundingClientRect().height / 2
      : anchor.offsetTop + anchor.offsetHeight / 2;
    setPreview({ index, topPx });
  };

  const handleSelectItem = (
    event: MouseEvent<HTMLAnchorElement>,
    itemId: string,
  ) => {
    if (!isPlainLeftClick(event)) return;
    event.preventDefault();
    const container = scrollContainerRef.current;
    const target = container
      ? findElementById(container, itemId)
      : document.getElementById(itemId);
    if (!target) return;

    setActiveId(itemId);
    scrollLockUntilRef.current = Date.now() + SCROLL_LOCK_MS;

    if (
      typeof window !== "undefined" &&
      window.location.hash !== `#${itemId}`
    ) {
      const nextUrl = `${window.location.pathname}${window.location.search}#${itemId}`;
      window.history.replaceState(window.history.state, "", nextUrl);
    }

    const prefersReducedMotion =
      typeof window !== "undefined" &&
      typeof window.matchMedia === "function" &&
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

  const handleItemFocus = (
    event: FocusEvent<HTMLAnchorElement>,
    index: number,
  ) => {
    if (event.target.matches(":focus-visible")) {
      updatePreviewForAnchor(index, event.currentTarget);
    }
  };

  const handleNavBlur = (event: FocusEvent<HTMLElement>) => {
    if (!event.currentTarget.contains(event.relatedTarget)) {
      setPreview(null);
    }
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    if (event.key === "Escape") {
      setPreview(null);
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
    <aside className="pointer-events-none absolute inset-y-0 right-0 z-10 hidden flex-col items-end py-4 pr-2 before:min-h-0 before:flex-1 before:content-[''] after:min-h-0 after:flex-[2] after:content-[''] @[60rem]/report:flex">
      <div ref={wrapperRef} className="relative flex min-h-0 items-center">
        {previewedItem && preview ? (
          <div
            role="tooltip"
            style={{ top: `${preview.topPx}px` }}
            className="bg-popover/95 border-border/80 pointer-events-none absolute right-13 w-64 -translate-y-1/2 rounded-lg border px-3 py-2 shadow-md backdrop-blur-sm"
          >
            {previewedItem.kind === "cta" ? (
              <CtaPreviewBadge actionKind={previewedItem.actionKind} />
            ) : null}
            <p className="text-foreground line-clamp-2 text-xs leading-snug font-bold">
              {previewedItem.text}
            </p>
            {previewedItem.preview ? (
              <p className="text-muted-foreground mt-1 line-clamp-2 text-[11px] leading-relaxed">
                {previewedItem.preview}
              </p>
            ) : null}
          </div>
        ) : null}
        <nav
          aria-label="Table of contents"
          onMouseLeave={() => setPreview(null)}
          onBlur={handleNavBlur}
          onKeyDown={handleKeyDown}
          onWheel={handleWheel}
          className="pointer-events-auto max-h-full min-h-0 overflow-y-auto py-2 pr-1.5 pl-2"
        >
          <ul className="flex w-7 flex-col items-end">
            {items.map((item, index) => {
              const isActive = item.id === effectiveActiveId;
              const isPreviewed = preview?.index === index;
              const barWidthPx = getBarWidthPx(
                item,
                minHeadingLevel,
                index,
                preview?.index ?? null,
              );
              return (
                <li key={item.id}>
                  <a
                    href={`#${item.id}`}
                    aria-current={isActive ? "location" : undefined}
                    onMouseEnter={(event) =>
                      updatePreviewForAnchor(index, event.currentTarget)
                    }
                    onFocus={(event) => handleItemFocus(event, index)}
                    onClick={(event) => handleSelectItem(event, item.id)}
                    className="group/toc-item focus-visible:ring-ring flex h-3.5 items-center justify-end rounded-sm px-1 focus-visible:ring-2 focus-visible:outline-hidden"
                  >
                    <span className="sr-only">{item.text}</span>
                    <span
                      aria-hidden="true"
                      data-toc-kind={item.kind}
                      style={{ width: `${barWidthPx}px` }}
                      className={cn(
                        "block shrink-0 rounded-full transition-[width,background-color,box-shadow] duration-150 ease-out motion-reduce:transition-none",
                        item.kind === "cta" ? "h-[3px]" : "h-0.5",
                        getBarColorClass(item, isActive, isPreviewed),
                      )}
                    />
                  </a>
                </li>
              );
            })}
          </ul>
        </nav>
      </div>
    </aside>
  );
}
