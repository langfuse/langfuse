const TRACE_HIT_TARGET_PX = 8;
const TRACK_PADDING_PX = 4;
const PILL_INSET_PX = 2;

export type TraceHitBox = {
  index: number;
  /** Content-box pixels from the left of the flex track, after padding. */
  start: number;
  end: number;
  meetsTarget: boolean;
};

type WeightedPiece = {
  width: number;
  traceIndex: number | null;
};

/**
 * Hit box for each trace. A pill that is already at least 8px keeps its own
 * box. A narrower pill grows into the idle gaps beside it, sharing a gap with
 * another narrow neighbor, and never covers a neighbor's pill. Pills that
 * still cannot reach 8px stay on their visual box.
 */
export function layoutTraceHitBoxes(
  pieces: readonly WeightedPiece[],
  trackPx: number,
): TraceHitBox[] {
  const total = pieces.reduce((sum, piece) => sum + piece.width, 0);
  const inner = trackPx - TRACK_PADDING_PX;
  if (inner <= 0 || total <= 0) return [];

  const cells: {
    traceIndex: number | null;
    start: number;
    end: number;
  }[] = [];
  let cursor = 0;
  for (const piece of pieces) {
    const width = (piece.width / total) * inner;
    cells.push({
      traceIndex: piece.traceIndex,
      start: cursor,
      end: cursor + width,
    });
    cursor += width;
  }

  const traces = cells.flatMap((cell) => {
    if (cell.traceIndex === null) return [];
    const pillStart = cell.start + PILL_INSET_PX / 2;
    const pillEnd = cell.end - PILL_INSET_PX / 2;
    return [
      {
        index: cell.traceIndex,
        start: pillStart,
        end: Math.max(pillStart, pillEnd),
      },
    ];
  });

  return traces.map((trace, position) => {
    const visual = trace.end - trace.start;
    if (visual >= TRACE_HIT_TARGET_PX) {
      return {
        index: trace.index,
        start: trace.start,
        end: trace.end,
        meetsTarget: true,
      };
    }
    const previous = traces[position - 1];
    const next = traces[position + 1];
    const leftBound = previous ? previous.end : 0;
    const rightBound = next ? next.start : inner;
    const leftGap = Math.max(0, trace.start - leftBound);
    const rightGap = Math.max(0, rightBound - trace.end);
    const previousShort = previous
      ? previous.end - previous.start < TRACE_HIT_TARGET_PX
      : false;
    const nextShort = next
      ? next.end - next.start < TRACE_HIT_TARGET_PX
      : false;
    const leftShare = previousShort ? leftGap / 2 : leftGap;
    const rightShare = nextShort ? rightGap / 2 : rightGap;
    let extraLeft = Math.min(leftShare, (TRACE_HIT_TARGET_PX - visual) / 2);
    let extraRight = Math.min(rightShare, (TRACE_HIT_TARGET_PX - visual) / 2);
    let still = TRACE_HIT_TARGET_PX - visual - extraLeft - extraRight;
    if (still > 0) {
      const moreLeft = Math.min(Math.max(0, still), leftShare - extraLeft);
      extraLeft += moreLeft;
      still -= moreLeft;
      const moreRight = Math.min(Math.max(0, still), rightShare - extraRight);
      extraRight += moreRight;
    }
    const start = trace.start - extraLeft;
    const end = trace.end + extraRight;
    return {
      index: trace.index,
      start,
      end,
      meetsTarget: end - start >= TRACE_HIT_TARGET_PX - 0.01,
    };
  });
}
