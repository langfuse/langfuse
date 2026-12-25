"use client";

import Link from "next/link";
import { type ReactNode, type Ref, useCallback, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { ChevronLeft, ChevronRight } from "@langfuse/icons";

import { IconButton } from "@/src/components/design-system/IconButton/IconButton";

import styles from "./HomeBannerCarouselView.module.css";

type HomeBannerSlide = "coding_agents" | "topics";

const MCP_SERVER_DOCS_HREF =
  "https://langfuse.com/docs/api-and-data-platform/features/mcp-server";
// The command in the terminal illustration, one entry per line.
const TERMINAL_COMMAND_LINES = [
  "$ npx langfuse-cli api",
  "traces list",
] as const;

const TEXT_COLUMN_CLASS_NAME =
  "flex min-w-0 flex-1 flex-col justify-center gap-0.5 pr-5 min-[420px]:pr-0";
// The frame both illustrations sit in, on the card's bottom edge. Too wide to
// keep next to the text on a phone.
const ART_CLASS_NAME =
  "bg-card relative mr-6 hidden h-16 w-37.5 shrink-0 self-end rounded-t-lg border border-b-0 px-1 pt-1 min-[420px]:block";
const TRAFFIC_LIGHT_CLASS_NAME = "size-1.5 rounded-full";
// Beside the card while the pointer is over the banner or keyboard focus is in
// it. Taps pass through: touch screens swipe instead, and `hover` never
// matches there. Left out unless a `home` container around the banner has room
// beside a card of the widest column. The box is as tall as the card and
// touches it, so the pointer stays on the banner on its way to the button.
const ARROW_CLASS_NAME =
  "pointer-events-none absolute inset-y-0 hidden items-center opacity-0 transition-opacity group-hover/banner:pointer-events-auto group-hover/banner:opacity-100 group-has-focus-visible/banner:pointer-events-auto group-has-focus-visible/banner:opacity-100 @min-[60rem]/home:flex";

/** One slide's card. All of it is the link. */
function BannerLink({
  href,
  opensInNewTab = false,
  onClick,
  onHover,
  children,
}: {
  href: string;
  opensInNewTab?: boolean;
  onClick: () => void;
  onHover: () => void;
  children: ReactNode;
}) {
  return (
    <Link
      href={href}
      target={opensInNewTab ? "_blank" : undefined}
      rel={opensInNewTab ? "noopener" : undefined}
      onClick={onClick}
      // A tap also enters the card; only a mouse hovers.
      onPointerEnter={(event) => {
        if (event.pointerType === "mouse") {
          onHover();
        }
      }}
      className="bg-surface-section text-foreground focus-visible:ring-foreground/20 flex h-20 w-full gap-4 overflow-hidden rounded-[14px] pl-5 focus-visible:ring-3 focus-visible:outline-hidden"
    >
      {children}
    </Link>
  );
}

function CodingAgentsSlide({
  onClick,
  onHover,
}: {
  onClick: () => void;
  onHover: () => void;
}) {
  return (
    <BannerLink
      href={MCP_SERVER_DOCS_HREF}
      opensInNewTab
      onClick={onClick}
      onHover={onHover}
    >
      <span className={TEXT_COLUMN_CLASS_NAME}>
        <span className="text-sm font-bold">
          Use Langfuse with coding agents
        </span>
        <span className="text-muted-foreground text-xs">
          Connect the MCP server or CLI so your agent can query traces.
        </span>
      </span>
      <span aria-hidden className={ART_CLASS_NAME}>
        <span
          className={`flex h-full flex-col gap-1.5 rounded-t-[5px] px-2 py-1.75 ${styles.terminal}`}
        >
          <span className="flex gap-1">
            <span
              className={`${TRAFFIC_LIGHT_CLASS_NAME} ${styles.trafficClose}`}
            />
            <span
              className={`${TRAFFIC_LIGHT_CLASS_NAME} ${styles.trafficMinimize}`}
            />
            <span
              className={`${TRAFFIC_LIGHT_CLASS_NAME} ${styles.trafficZoom}`}
            />
          </span>
          <span className="font-mono">
            {TERMINAL_COMMAND_LINES[0]}
            <br />
            &nbsp;&nbsp;{TERMINAL_COMMAND_LINES[1]}
            <span className={styles.terminalCheck}> ✓</span>
            <span
              className={`ml-1 inline-block h-2.75 w-1.25 ${styles.terminalCursor}`}
            />
          </span>
        </span>
      </span>
    </BannerLink>
  );
}

function TopicsSlide({
  href,
  onClick,
  onHover,
}: {
  href: string;
  onClick: () => void;
  onHover: () => void;
}) {
  return (
    <BannerLink href={href} onClick={onClick} onHover={onHover}>
      <span className={TEXT_COLUMN_CLASS_NAME}>
        <span className="text-sm font-bold">Introducing Topics</span>
        <span className="text-muted-foreground text-xs">
          Group traces into clusters to discover patterns in your data.
        </span>
      </span>
      {/* The tiles fill the same area as the terminal: 4px inside the frame,
          down to its bottom edge. */}
      <span aria-hidden className={ART_CLASS_NAME}>
        <span
          className={`absolute top-1 bottom-0 left-1 w-15.5 rounded-tl-[5px] rounded-tr-[3px] ${styles.tileVioletBig}`}
        />
        <span
          className={`absolute top-1 left-17.25 h-8.25 w-10.5 rounded-[3px] ${styles.tileBlueBig}`}
        />
        <span
          className={`absolute top-1 left-28.5 h-8.25 w-7.5 rounded-[3px] rounded-tr-[5px] ${styles.tileAmberBig}`}
        />
        <span
          className={`absolute top-10 bottom-0 left-17.25 w-6.5 rounded-t-[3px] ${styles.tileVioletSmall}`}
        />
        <span
          className={`absolute top-10 bottom-0 left-24.5 w-5.5 rounded-t-[3px] ${styles.tileBlueSmall}`}
        />
        <span
          className={`absolute top-10 bottom-0 left-30.75 w-3 rounded-t-[3px] ${styles.tileAmberSmall}`}
        />
        <span
          className={`absolute top-10 bottom-0 left-34.5 w-1.5 rounded-t-[3px] ${styles.tileRest}`}
        />
      </span>
    </BannerLink>
  );
}

/**
 * Which slide the track shows, and the ways to move it. The track's scroll
 * position owns the answer; the state follows it.
 */
function useSlideTrack(
  initialIndex: number,
  slideCount: number,
  onAfterSwitch: (index: number) => void,
) {
  const [scrolledIndex, setScrolledIndex] = useState(initialIndex);
  const activeIndex = Math.min(scrolledIndex, slideCount - 1);
  // Scroll events can outrun a render; each switch is reported once.
  const reportedIndexRef = useRef(initialIndex);

  const trackRef = useRef<HTMLDivElement | null>(null);
  const attachTrack = useCallback(
    (track: HTMLDivElement | null) => {
      trackRef.current = track;
      track?.scrollTo({
        left: initialIndex * track.clientWidth,
        behavior: "instant",
      });
    },
    [initialIndex],
  );

  const showSlide = (index: number) => {
    const track = trackRef.current;
    track?.scrollTo({ left: index * track.clientWidth });
  };

  const followTrack = (track: HTMLDivElement) => {
    const index = Math.min(
      Math.max(Math.round(track.scrollLeft / track.clientWidth), 0),
      slideCount - 1,
    );
    if (index !== reportedIndexRef.current) {
      reportedIndexRef.current = index;
      onAfterSwitch(index);
    }
    if (index === activeIndex) return;
    if (!track.contains(document.activeElement)) {
      setScrolledIndex(index);
      return;
    }
    // The slide holding focus turns inert, which would drop focus to the
    // page. Commit first so the new slide can take it.
    flushSync(() => {
      setScrolledIndex(index);
    });
    track.children[index]
      ?.querySelector<HTMLElement>("a[href]")
      ?.focus({ preventScroll: true });
  };

  return {
    activeIndex,
    attachTrack,
    followTrack,
    showSlide,
    showPreviousSlide: () => {
      showSlide((activeIndex - 1 + slideCount) % slideCount);
    },
    showNextSlide: () => {
      showSlide((activeIndex + 1) % slideCount);
    },
  };
}

/**
 * The slides side by side, one scrollport wide each. The padding keeps the
 * card's focus ring inside the scrollport; the negative margin keeps the card
 * where it would be without it.
 */
function SlideTrack({
  ref,
  slides,
  activeIndex,
  topicsHref,
  onScroll,
  onBeforeSlideOpen,
  onSlideHover,
}: {
  ref: Ref<HTMLDivElement>;
  slides: HomeBannerSlide[];
  activeIndex: number;
  topicsHref?: string;
  onScroll: (track: HTMLDivElement) => void;
  onBeforeSlideOpen: (slide: HomeBannerSlide) => void;
  onSlideHover: (slide: HomeBannerSlide) => void;
}) {
  return (
    <div
      ref={ref}
      onScroll={(event) => {
        onScroll(event.currentTarget);
      }}
      className={`-m-1 flex snap-x snap-mandatory overflow-x-auto overflow-y-hidden overscroll-x-contain scroll-smooth motion-reduce:scroll-auto ${styles.track}`}
    >
      {slides.map((slide, index) => (
        <div
          key={slide}
          inert={index !== activeIndex}
          className="w-full shrink-0 snap-start snap-always p-1"
        >
          {slide === "topics" && topicsHref ? (
            <TopicsSlide
              href={topicsHref}
              onClick={() => {
                onBeforeSlideOpen("topics");
              }}
              onHover={() => {
                onSlideHover("topics");
              }}
            />
          ) : (
            <CodingAgentsSlide
              onClick={() => {
                onBeforeSlideOpen("coding_agents");
              }}
              onHover={() => {
                onSlideHover("coding_agents");
              }}
            />
          )}
        </div>
      ))}
    </div>
  );
}

function SlideArrows({
  onPrevious,
  onNext,
}: {
  onPrevious: () => void;
  onNext: () => void;
}) {
  return (
    <>
      <span className={`${ARROW_CLASS_NAME} right-full pr-3`}>
        <IconButton
          icon={ChevronLeft}
          label="Previous slide"
          variant="ghost"
          onClick={onPrevious}
        />
      </span>
      <span className={`${ARROW_CLASS_NAME} left-full pl-3`}>
        <IconButton
          icon={ChevronRight}
          label="Next slide"
          variant="ghost"
          onClick={onNext}
        />
      </span>
    </>
  );
}

function Pager({
  slides,
  activeIndex,
  onSelect,
}: {
  slides: HomeBannerSlide[];
  activeIndex: number;
  onSelect: (index: number) => void;
}) {
  return (
    <div className="flex gap-2">
      {slides.map((slide, index) => (
        <button
          key={slide}
          type="button"
          aria-label={`Slide ${index + 1} of ${slides.length}`}
          aria-current={index === activeIndex ? "true" : undefined}
          onClick={() => {
            onSelect(index);
          }}
          className={`focus-visible:ring-foreground/20 relative size-1.5 rounded-full after:absolute after:-inset-1 focus-visible:ring-3 focus-visible:outline-hidden ${
            index === activeIndex
              ? "bg-foreground-tertiary"
              : "bg-border-contrast"
          }`}
        />
      ))}
    </div>
  );
}

/**
 * The banner under Home's Ask box: one slide at a time. The slides sit side
 * by side in a track that scrolls sideways and snaps to a slide, so a swipe
 * or a trackpad moves it; the arrows beside it and the pager scroll it too.
 */
export function HomeBannerCarouselView({
  topicsHref,
  initialSlide = "coding_agents",
  onBeforeSlideOpen,
  onSlideHover,
  onAfterSlideSwitch,
}: {
  /** The project's Topics page. Without it the Topics slide is left out. */
  topicsHref?: string;
  initialSlide?: HomeBannerSlide;
  onBeforeSlideOpen: (slide: HomeBannerSlide) => void;
  /** The mouse pointer entered a slide's card. */
  onSlideHover: (slide: HomeBannerSlide) => void;
  /** The track moved to another slide: by pager, arrow, swipe or key. */
  onAfterSlideSwitch: (slide: HomeBannerSlide) => void;
}) {
  const slides: HomeBannerSlide[] = topicsHref
    ? ["coding_agents", "topics"]
    : ["coding_agents"];
  const track = useSlideTrack(
    Math.max(slides.indexOf(initialSlide), 0),
    slides.length,
    (index) => {
      const slide = slides[index];
      if (slide) {
        onAfterSlideSwitch(slide);
      }
    },
  );
  const canSwitch = slides.length > 1;

  return (
    <div className="group/banner flex flex-col items-center gap-4">
      <div className="relative w-full">
        <SlideTrack
          ref={track.attachTrack}
          slides={slides}
          activeIndex={track.activeIndex}
          topicsHref={topicsHref}
          onScroll={track.followTrack}
          onBeforeSlideOpen={onBeforeSlideOpen}
          onSlideHover={onSlideHover}
        />
        {canSwitch ? (
          <SlideArrows
            onPrevious={track.showPreviousSlide}
            onNext={track.showNextSlide}
          />
        ) : null}
      </div>
      {canSwitch ? (
        <Pager
          slides={slides}
          activeIndex={track.activeIndex}
          onSelect={track.showSlide}
        />
      ) : null}
    </div>
  );
}
