"use client";

import Link from "next/link";
import { type ReactNode, useEffect, useState } from "react";

import { FeatureReleaseStatus } from "@/src/components/design-system/FeatureReleaseStatus/FeatureReleaseStatus";
import {
  treemapTileClasses,
  unassignedTileClasses,
} from "@/src/features/topics/topic-map-colors";

import styles from "./HomeBannerCarouselView.module.css";

type HomeBannerSlide = "coding_agents" | "topics";

const AUTOPLAY_INTERVAL_MS = 6000;
const AGENTIC_ACCESS_DOCS_HREF =
  "https://langfuse.com/docs/observability/features/agentic-access";
// The command in the terminal illustration, one entry per line.
const TERMINAL_COMMAND_LINES = [
  "$ npx langfuse-cli api",
  "traces list",
] as const;

const TEXT_COLUMN_CLASS_NAME =
  "flex min-w-0 flex-1 flex-col justify-center gap-0.5 pr-5 min-[420px]:pr-0";
// Sits on the card's bottom edge; too wide to keep next to the text on a phone.
const ILLUSTRATION_CLASS_NAME = `mr-6 hidden h-16 w-37.5 shrink-0 self-end overflow-hidden rounded-t-lg ${styles.illustration}`;
const TILE_CLASS_NAME = "absolute rounded-[3px]";
const TILE_LABEL_CLASS_NAME = "absolute h-0.75 rounded-xs";

const tileHue = (rank: number) => ({
  big: treemapTileClasses(rank, true).tile,
  small: treemapTileClasses(rank, false).tile,
  label: treemapTileClasses(rank, true).active,
});
const VIOLET = tileHue(0);
const BLUE = tileHue(1);
const AMBER = tileHue(2);

const prefersReducedMotion = () =>
  window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/** One slide's card. All of it is the link. */
function BannerLink({
  href,
  opensInNewTab = false,
  onClick,
  children,
}: {
  href: string;
  opensInNewTab?: boolean;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <Link
      href={href}
      target={opensInNewTab ? "_blank" : undefined}
      rel={opensInNewTab ? "noopener" : undefined}
      onClick={onClick}
      className="bg-muted dark:bg-tertiary text-foreground focus-visible:ring-foreground/20 flex h-20 w-full max-w-140 gap-4 overflow-hidden rounded-[14px] pl-5 focus-visible:ring-3 focus-visible:outline-hidden"
    >
      {children}
    </Link>
  );
}

function CodingAgentsSlide({ onClick }: { onClick: () => void }) {
  return (
    <BannerLink href={AGENTIC_ACCESS_DOCS_HREF} opensInNewTab onClick={onClick}>
      <span className={TEXT_COLUMN_CLASS_NAME}>
        <span className="text-sm font-bold">
          Use Langfuse with coding agents
        </span>
        <span className="text-muted-foreground text-xs">
          Connect the MCP server or CLI so your agent can query your traces.
        </span>
      </span>
      <span
        aria-hidden
        className={`${ILLUSTRATION_CLASS_NAME} ${styles.terminal} flex-col gap-1.5 px-2.5 py-2 min-[420px]:flex`}
      >
        <span className="flex gap-1.25">
          <span className={`size-1.75 rounded-full ${styles.trafficClose}`} />
          <span
            className={`size-1.75 rounded-full ${styles.trafficMinimize}`}
          />
          <span className={`size-1.75 rounded-full ${styles.trafficZoom}`} />
        </span>
        <span className="font-mono">
          {TERMINAL_COMMAND_LINES[0]}
          <br />
          &nbsp;&nbsp;{TERMINAL_COMMAND_LINES[1]}
          <span className={styles.terminalCheck}> ✓</span>
          <span
            className={`ml-1 inline-block h-3 w-1.5 ${styles.terminalCursor}`}
          />
        </span>
      </span>
    </BannerLink>
  );
}

function TopicsSlide({ href, onClick }: { href: string; onClick: () => void }) {
  return (
    <BannerLink href={href} onClick={onClick}>
      <span className={TEXT_COLUMN_CLASS_NAME}>
        <span className="flex items-baseline gap-2 text-sm font-bold">
          Topics
          <FeatureReleaseStatus status="beta" />
        </span>
        <span className="text-muted-foreground text-xs">
          Group traces into clusters to discover patterns in your data.
        </span>
      </span>
      <span
        aria-hidden
        className={`${ILLUSTRATION_CLASS_NAME} bg-card relative border border-b-0 min-[420px]:block`}
      >
        <span
          className={`${TILE_CLASS_NAME} top-2 left-2 h-14 w-14.5 ${VIOLET.big}`}
        >
          <span
            className={`${TILE_LABEL_CLASS_NAME} top-1.5 left-1.5 w-6.5 ${VIOLET.label}`}
          />
          <span
            className={`${TILE_LABEL_CLASS_NAME} top-3 left-1.5 w-4 ${VIOLET.label}`}
          />
        </span>
        <span
          className={`${TILE_CLASS_NAME} top-2 left-17 h-8 w-9.5 ${BLUE.big}`}
        >
          <span
            className={`${TILE_LABEL_CLASS_NAME} top-1.25 left-1.25 w-4.5 ${BLUE.label}`}
          />
        </span>
        <span
          className={`${TILE_CLASS_NAME} top-2 left-27 h-8 w-8.5 ${AMBER.big}`}
        >
          <span
            className={`${TILE_LABEL_CLASS_NAME} top-1.25 left-1.25 w-3.5 ${AMBER.label}`}
          />
        </span>
        <span
          className={`${TILE_CLASS_NAME} top-10.5 left-17 h-5.5 w-6 ${VIOLET.small}`}
        />
        <span
          className={`${TILE_CLASS_NAME} top-10.5 left-23.5 h-5.5 w-5 ${BLUE.small}`}
        />
        <span
          className={`${TILE_CLASS_NAME} top-10.5 left-29 h-5.5 w-3.5 ${AMBER.small}`}
        />
        <span
          className={`${TILE_CLASS_NAME} top-10.5 left-33 h-5.5 w-2.5 ${unassignedTileClasses.tile}`}
        />
      </span>
    </BannerLink>
  );
}

/**
 * The banner under Home's Ask box: one slide at a time, switched by the pager
 * or on a timer.
 */
export function HomeBannerCarouselView({
  topicsHref,
  initialSlide = "coding_agents",
  onSlideClick,
}: {
  /** The project's Topics page. Without it the Topics slide is left out. */
  topicsHref?: string;
  initialSlide?: HomeBannerSlide;
  onSlideClick: (slide: HomeBannerSlide) => void;
}) {
  const slides: HomeBannerSlide[] = topicsHref
    ? ["coding_agents", "topics"]
    : ["coding_agents"];
  const [selectedSlide, setSelectedSlide] = useState(initialSlide);
  const [isPointerOver, setIsPointerOver] = useState(false);
  const [hasFocusInside, setHasFocusInside] = useState(false);

  const activeSlide = slides.includes(selectedSlide)
    ? selectedSlide
    : "coding_agents";
  const isAutoplaying = slides.length > 1 && !isPointerOver && !hasFocusInside;

  // The timer is the external system: it shows the other slide after a
  // while, unless the pointer or focus is on the banner or the person asked
  // for reduced motion.
  useEffect(() => {
    if (!isAutoplaying || prefersReducedMotion()) {
      return;
    }

    const timeout = window.setTimeout(() => {
      setSelectedSlide(
        activeSlide === "coding_agents" ? "topics" : "coding_agents",
      );
    }, AUTOPLAY_INTERVAL_MS);

    return () => {
      window.clearTimeout(timeout);
    };
  }, [activeSlide, isAutoplaying]);

  return (
    <div
      className="flex flex-col items-center gap-3"
      onMouseEnter={() => {
        setIsPointerOver(true);
      }}
      onMouseLeave={() => {
        setIsPointerOver(false);
      }}
      onFocus={() => {
        setHasFocusInside(true);
      }}
      onBlur={() => {
        setHasFocusInside(false);
      }}
    >
      {activeSlide === "topics" && topicsHref ? (
        <TopicsSlide
          href={topicsHref}
          onClick={() => {
            onSlideClick("topics");
          }}
        />
      ) : (
        <CodingAgentsSlide
          onClick={() => {
            onSlideClick("coding_agents");
          }}
        />
      )}
      {/* TODO: if the banner can be dismissed, its close button goes in the
          card's top right corner, next to the link and not inside it. */}
      {slides.length > 1 ? (
        <div className="flex gap-2">
          {slides.map((slide, index) => (
            <button
              key={slide}
              type="button"
              aria-label={`Slide ${index + 1} of ${slides.length}`}
              aria-current={slide === activeSlide ? "true" : undefined}
              onClick={() => {
                setSelectedSlide(slide);
              }}
              className={`focus-visible:ring-foreground/20 relative size-1.5 rounded-full after:absolute after:-inset-1 focus-visible:ring-3 focus-visible:outline-hidden ${
                slide === activeSlide
                  ? "bg-foreground-tertiary"
                  : "bg-border-contrast"
              }`}
            />
          ))}
        </div>
      ) : null}
    </div>
  );
}
