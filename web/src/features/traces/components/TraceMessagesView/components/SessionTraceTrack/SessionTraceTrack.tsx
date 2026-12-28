import { useLayoutEffect, useRef, useState } from "react";
import { CustomTooltip } from "@/src/components/design-system/CustomTooltip/CustomTooltip";
import { cn } from "@/src/utils/tailwind";
import { layoutSessionTracePieces } from "./fns/layoutSessionTracePieces";
import { tracesFitHitTarget } from "./fns/tracesFitHitTarget";

type SessionTracePiece = ReturnType<
  typeof layoutSessionTracePieces
>["pieces"][number];

const pillClassName = "rounded-xs";

const pieceClassName = {
  fill: `bg-link ${pillClassName}`,
  muted: `bg-link/20 ${pillClassName}`,
} as const;

const clockClassName = "ph-no-capture absolute inset-y-0 flex items-center";

const HOVER_REACH_PX = 4;
const CELL_PADDING_PX = 1;
const MIN_BAR_PX = 0.5;

export type SessionTraceTrackTrace = {
  id: string;
  name?: string | null;
  start: number;
  end: number;
};

export function SessionTraceTrack({
  traces,
  activeIndex,
  onSelect,
}: {
  traces: readonly SessionTraceTrackTrace[];
  activeIndex: number;
  onSelect?: (index: number) => void;
}) {
  const trackRef = useRef<HTMLDivElement>(null);
  const width = useElementWidth(trackRef);
  const layout = layoutSessionTracePieces(traces, activeIndex);
  const pieces = layout.pieces;
  const tracePieces = pieces.filter((piece) => piece.trace);
  // A long session thins the padding, so every trace keeps a bar on the track.
  const cellPaddingPx =
    width > 0 && pieces.length > 0
      ? Math.min(
          CELL_PADDING_PX,
          Math.max(0, (width / pieces.length - MIN_BAR_PX) / 2),
        )
      : CELL_PADDING_PX;
  const clickable =
    Boolean(onSelect) &&
    tracesFitHitTarget(
      pieces.map((piece) => piece.width),
      tracePieces.map((piece) => piece.width),
      width,
      cellPaddingPx,
    );
  const totalWidth = pieces.reduce((sum, piece) => sum + piece.width, 0);
  const flexiblePx = Math.max(0, width - 2 * cellPaddingPx * pieces.length);
  const pxPerWidth = totalWidth > 0 ? flexiblePx / totalWidth : 0;

  return (
    <div
      ref={trackRef}
      role="group"
      aria-label="Session timeline"
      className="bg-muted relative flex h-5 min-w-0 flex-1 overflow-hidden rounded-sm"
    >
      {pieces.map((piece, index) => {
        const trace = piece.trace;
        const interactive = clickable && trace && onSelect;
        let edge: "start" | "end" | undefined;
        if (index === 0) edge = "start";
        else if (index === pieces.length - 1) edge = "end";
        return (
          <span
            key={trace ? trace.id : `${piece.tone}-${index}`}
            className="flex h-full min-w-0"
            style={{
              flexGrow: piece.width,
              flexBasis: 0,
              paddingInline: cellPaddingPx,
            }}
          >
            {renderPiece(
              piece,
              Boolean(interactive),
              traces.length,
              onSelect,
              edge,
              hoverReach(
                pieces[index - 1],
                pieces[index + 1],
                pxPerWidth,
                cellPaddingPx,
              ),
            )}
          </span>
        );
      })}
      <TrackTimes
        width={width}
        startClock={layout.startClock}
        endClock={layout.endClock}
        active={pieces.find((piece) => piece.tone === "fill")?.trace}
        edgeTone={{
          start: pieces[0]?.tone,
          end: pieces[pieces.length - 1]?.tone,
        }}
      />
    </div>
  );
}

function TrackTimes({
  width,
  startClock,
  endClock,
  active,
  edgeTone,
}: {
  width: number;
  startClock: string;
  endClock: string;
  active?: SessionTracePiece["trace"];
  edgeTone: {
    start?: SessionTracePiece["tone"];
    end?: SessionTracePiece["tone"];
  };
}) {
  const startRef = useRef<HTMLSpanElement>(null);
  const endRef = useRef<HTMLSpanElement>(null);
  const activeStartRef = useRef<HTMLSpanElement>(null);
  const activeEndRef = useRef<HTMLSpanElement>(null);
  const [visible, setVisible] = useState({
    start: true,
    end: true,
    active: "both" as "both" | "start" | "none",
    activeStartLeft: 0,
    activeEndLeft: 0,
  });

  useLayoutEffect(() => {
    const track = startRef.current?.parentElement?.parentElement;
    const activeSegment = track?.querySelector("[data-active]");
    if (!track || !(activeSegment instanceof HTMLElement)) return;
    const trackBox = track.getBoundingClientRect();
    const segmentBox = activeSegment.getBoundingClientRect();
    const startBox = startRef.current?.getBoundingClientRect();
    const endBox = endRef.current?.getBoundingClientRect();
    const activeStartBox = activeStartRef.current?.getBoundingClientRect();
    const activeEndBox = activeEndRef.current?.getBoundingClientRect();
    const startSegment = track.querySelector("[data-edge=start]");
    const endSegment = track.querySelector("[data-edge=end]");
    const startSegmentBox = boxOf(startSegment);
    const endSegmentBox = boxOf(endSegment);
    const pad = 6;
    const activeStartWidth = activeStartBox?.width ?? 0;
    const activeEndWidth = activeEndBox?.width ?? 0;
    const bothFit =
      activeStartWidth + activeEndWidth + pad * 2 + 4 <= segmentBox.width;
    const startFits = activeStartWidth + pad * 2 <= segmentBox.width;
    let nextActive: "both" | "start" | "none" = "none";
    if (bothFit) nextActive = "both";
    else if (startFits) nextActive = "start";
    const activeStartLeft = segmentBox.left - trackBox.left + pad;
    const activeEndLeft =
      segmentBox.right - trackBox.left - activeEndWidth - pad;
    const activeStartRight = trackBox.left + activeStartLeft + activeStartWidth;
    const activeEndRight =
      nextActive === "both"
        ? trackBox.left + activeEndLeft + activeEndWidth
        : activeStartRight;
    const sessionEdgesCollide = Boolean(
      startBox && endBox && startBox.right + 4 > endBox.left,
    );
    const hitsActive = (label: DOMRect | undefined) =>
      Boolean(
        nextActive !== "none" &&
        label &&
        label.right + 4 > trackBox.left + activeStartLeft &&
        label.left - 4 < activeEndRight,
      );
    const next = {
      start: Boolean(
        fitsIn(startBox, startSegmentBox) &&
        !sessionEdgesCollide &&
        !hitsActive(startBox),
      ),
      end: Boolean(
        fitsIn(endBox, endSegmentBox) &&
        !sessionEdgesCollide &&
        !hitsActive(endBox),
      ),
      active: nextActive,
      activeStartLeft,
      activeEndLeft,
    };
    setVisible((current) =>
      current.start === next.start &&
      current.end === next.end &&
      current.active === next.active &&
      Math.abs(current.activeStartLeft - next.activeStartLeft) < 0.5 &&
      Math.abs(current.activeEndLeft - next.activeEndLeft) < 0.5
        ? current
        : next,
    );
  }, [
    width,
    startClock,
    endClock,
    active?.index,
    active?.clock,
    active?.endClock,
  ]);

  const edgeClass = (tone?: SessionTracePiece["tone"]) =>
    tone === "fill" ? "text-background" : "text-muted-foreground";

  return (
    <div className="pointer-events-none absolute inset-0 text-sm leading-normal tabular-nums">
      <span
        ref={startRef}
        className={cn(
          clockClassName,
          "left-1.5",
          edgeClass(edgeTone.start),
          !visible.start && "invisible",
        )}
      >
        <ClockText>{startClock}</ClockText>
      </span>
      <span
        ref={endRef}
        className={cn(
          clockClassName,
          "right-1.5",
          edgeClass(edgeTone.end),
          !visible.end && "invisible",
        )}
      >
        <ClockText>{endClock}</ClockText>
      </span>
      {active ? (
        <span
          ref={activeStartRef}
          className={cn(
            clockClassName,
            "text-background",
            visible.active === "none" && "invisible",
          )}
          style={{ left: visible.activeStartLeft }}
        >
          <ClockText>{active.clock}</ClockText>
        </span>
      ) : null}
      {active ? (
        <span
          ref={activeEndRef}
          className={cn(
            clockClassName,
            "text-background",
            visible.active !== "both" && "invisible",
          )}
          style={{ left: visible.activeEndLeft }}
        >
          <ClockText>{active.endClock}</ClockText>
        </span>
      ) : null}
    </div>
  );
}

/**
 * The same line box as the label beside the track, lifted by the tab
 * underline, so the smaller clock text sits on that label's baseline.
 */
function ClockText({ children }: { children: string }) {
  return (
    <span className="pb-0.5">
      <span className="text-2xs">{children}</span>
    </span>
  );
}

function fitsIn(label: DOMRect | undefined, segment: DOMRect | undefined) {
  return Boolean(label && segment && label.width + 12 <= segment.width);
}

function boxOf(node: Element | null) {
  return node instanceof HTMLElement ? node.getBoundingClientRect() : undefined;
}

function renderPiece(
  piece: SessionTracePiece,
  interactive: boolean,
  total: number,
  onSelect: ((index: number) => void) | undefined,
  edge: "start" | "end" | undefined,
  reach: HoverReach,
) {
  const trace = piece.trace;
  if (interactive && trace && onSelect) {
    return (
      <TraceSegmentButton
        piece={piece}
        total={total}
        edge={edge}
        onSelect={() => onSelect(trace.index)}
      />
    );
  }
  if (trace) {
    return (
      <TraceSegment piece={piece} total={total} edge={edge} reach={reach} />
    );
  }
  if (piece.idle) return <IdleGap piece={piece} edge={edge} />;
  return <span className="h-full w-full min-w-0" data-edge={edge} />;
}

function TraceSegmentButton({
  piece,
  total,
  onSelect,
  edge,
}: {
  piece: SessionTracePiece;
  total: number;
  onSelect: () => void;
  edge?: "start" | "end";
}) {
  const trace = piece.trace;
  const label = `Go to trace ${trace?.position} of ${total}, ${trace?.clock}`;
  return (
    <CustomTooltip content={<TraceTooltipLines piece={piece} total={total} />}>
      {({ getTriggerProps }) => (
        <button
          type="button"
          aria-label={label}
          className={cn(
            "ph-no-capture focus-visible:outline-link h-full w-full min-w-0 cursor-pointer focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2",
            piece.tone === "fill"
              ? cn(pieceClassName.fill, "min-w-1 hover:brightness-110")
              : cn(pieceClassName.muted, "hover:bg-link/30"),
          )}
          data-edge={edge}
          data-active={piece.tone === "fill" ? "" : undefined}
          onClick={onSelect}
          {...getTriggerProps()}
        />
      )}
    </CustomTooltip>
  );
}

type HoverReach = { start: number; end: number };

/**
 * How far a trace's hover area extends past its thin bar: up to a third of
 * the space to the next trace, so neighbouring areas never overlap.
 */
function hoverReach(
  before: SessionTracePiece | undefined,
  after: SessionTracePiece | undefined,
  pxPerWidth: number,
  cellPaddingPx: number,
): HoverReach {
  const reach = (neighbour: SessionTracePiece | undefined) => {
    if (!neighbour) return HOVER_REACH_PX;
    const gapCellPx = neighbour.trace
      ? 0
      : neighbour.width * pxPerWidth + 2 * cellPaddingPx;
    return Math.min(HOVER_REACH_PX, (gapCellPx + 2 * cellPaddingPx) / 3);
  };
  return { start: reach(before), end: reach(after) };
}

/** A trace too narrow to click still shows its details on hover. */
function TraceSegment({
  piece,
  total,
  edge,
  reach,
}: {
  piece: SessionTracePiece;
  total: number;
  edge?: "start" | "end";
  reach: HoverReach;
}) {
  const trace = piece.trace;
  const label = `Trace ${trace?.position} of ${total}, started ${trace?.clock}, ${trace?.durationLabel}`;
  return (
    <CustomTooltip content={<TraceTooltipLines piece={piece} total={total} />}>
      {({ getTriggerProps }) => (
        <span
          role="img"
          aria-label={label}
          className={cn(
            "ph-no-capture relative h-full w-full min-w-0",
            piece.tone === "fill"
              ? cn(pieceClassName.fill, "min-w-1")
              : pieceClassName.muted,
          )}
          data-edge={edge}
          data-active={piece.tone === "fill" ? "" : undefined}
          {...getTriggerProps()}
          tabIndex={-1}
        >
          <span
            aria-hidden
            className="absolute inset-y-0"
            style={{ left: -reach.start, right: -reach.end }}
          />
        </span>
      )}
    </CustomTooltip>
  );
}

function TraceTooltipLines({
  piece,
  total,
}: {
  piece: SessionTracePiece;
  total: number;
}) {
  const trace = piece.trace;
  return (
    <TooltipLines
      title={trace?.name ?? ""}
      position={`${trace?.position}/${total}`}
      rows={[
        ["Started", trace?.clock],
        ["Duration", trace?.durationLabel],
      ]}
    />
  );
}

function IdleGap({
  piece,
  edge,
}: {
  piece: SessionTracePiece;
  edge?: "start" | "end";
}) {
  const idle = piece.idle;
  const label = `Idle from ${idle?.fromClock} to ${idle?.toClock}, ${idle?.durationLabel}, between trace ${idle?.fromPosition} and ${idle?.toPosition}`;
  return (
    <CustomTooltip
      content={
        <TooltipLines
          title="Idle"
          rows={[
            ["From", `${idle?.fromClock} to ${idle?.toClock}`],
            ["Duration", idle?.durationLabel],
          ]}
        />
      }
    >
      {({ getTriggerProps }) => (
        <span
          role="img"
          data-edge={edge}
          aria-label={label}
          className="h-full w-full min-w-0"
          {...getTriggerProps()}
          tabIndex={-1}
        />
      )}
    </CustomTooltip>
  );
}

function TooltipLines({
  title,
  position,
  rows,
}: {
  title: string;
  position?: string;
  rows: readonly (readonly [string, string | undefined])[];
}) {
  return (
    <span className="ph-no-capture flex flex-col text-left">
      <span className="flex items-baseline justify-between gap-3">
        <span>{title}</span>
        {position ? (
          <span className="text-muted-foreground tabular-nums">{position}</span>
        ) : null}
      </span>
      {rows.map(([label, value]) => (
        <span key={label}>
          <span className="text-muted-foreground">{label} </span>
          {value}
        </span>
      ))}
    </span>
  );
}

function useElementWidth(ref: { current: HTMLElement | null }) {
  const [width, setWidth] = useState(0);
  useLayoutEffect(() => {
    const node = ref.current;
    if (!node) return;
    const update = () => setWidth(node.clientWidth);
    update();
    const observer = new ResizeObserver(update);
    observer.observe(node);
    return () => observer.disconnect();
  }, [ref]);
  return width;
}
