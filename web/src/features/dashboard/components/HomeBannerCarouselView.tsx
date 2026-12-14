"use client";

import Link from "next/link";
import { type ReactNode, useState } from "react";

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
const TILE_CLASS_NAME = "absolute";
const TRAFFIC_LIGHT_CLASS_NAME = "size-1.5 rounded-full";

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
      className="bg-surface-section text-foreground focus-visible:ring-foreground/20 flex h-20 w-full max-w-140 gap-4 overflow-hidden rounded-[14px] pl-5 focus-visible:ring-3 focus-visible:outline-hidden"
    >
      {children}
    </Link>
  );
}

function CodingAgentsSlide({ onClick }: { onClick: () => void }) {
  return (
    <BannerLink href={MCP_SERVER_DOCS_HREF} opensInNewTab onClick={onClick}>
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

function TopicsSlide({ href, onClick }: { href: string; onClick: () => void }) {
  return (
    <BannerLink href={href} onClick={onClick}>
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
          className={`${TILE_CLASS_NAME} top-1 bottom-0 left-1 w-15.5 rounded-tl-[5px] rounded-tr-[3px] ${styles.tileVioletBig}`}
        />
        <span
          className={`${TILE_CLASS_NAME} top-1 left-17.25 h-8.25 w-10.5 rounded-[3px] ${styles.tileBlueBig}`}
        />
        <span
          className={`${TILE_CLASS_NAME} top-1 left-28.5 h-8.25 w-7.5 rounded-[3px] rounded-tr-[5px] ${styles.tileAmberBig}`}
        />
        <span
          className={`${TILE_CLASS_NAME} top-10 bottom-0 left-17.25 w-6.5 rounded-t-[3px] ${styles.tileVioletSmall}`}
        />
        <span
          className={`${TILE_CLASS_NAME} top-10 bottom-0 left-24.5 w-5.5 rounded-t-[3px] ${styles.tileBlueSmall}`}
        />
        <span
          className={`${TILE_CLASS_NAME} top-10 bottom-0 left-30.75 w-3 rounded-t-[3px] ${styles.tileAmberSmall}`}
        />
        <span
          className={`${TILE_CLASS_NAME} top-10 bottom-0 left-34.5 w-1.5 rounded-t-[3px] ${styles.tileRest}`}
        />
      </span>
    </BannerLink>
  );
}

/**
 * The banner under Home's Ask box: one slide at a time, switched by the
 * pager.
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

  const activeSlide = slides.includes(selectedSlide)
    ? selectedSlide
    : "coding_agents";

  return (
    <div className="flex flex-col items-center gap-4">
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
