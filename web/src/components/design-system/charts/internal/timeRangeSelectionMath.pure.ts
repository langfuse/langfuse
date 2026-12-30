/** Minimum finger travel before a drag becomes a date-range selection. */
const MIN_SELECTION_DRAG_PX = 10;

export type TimeExtent = {
  startMs: number;
  endMs: number;
  startX: number;
  endX: number;
};

export type TimeSelection = {
  startMs: number;
  endMs: number;
};

/**
 * A drag is a range selection once it is mostly horizontal and past the
 * threshold. A mostly vertical drag is a page scroll and must not zoom.
 * Below the threshold the gesture is still undecided, so a click does nothing.
 */
export function gestureIntent(
  dx: number,
  dy: number,
  minPx = MIN_SELECTION_DRAG_PX,
): "pending" | "select" | "scroll" {
  const horizontal = Math.abs(dx);
  const vertical = Math.abs(dy);
  if (horizontal < minPx && vertical < minPx) return "pending";
  if (horizontal >= minPx && horizontal >= vertical) return "select";
  return "scroll";
}

/** Map a plot x into the time extent, clamped to the domain. */
function timeAtPlotX(extent: TimeExtent, x: number): number {
  const startMs = Math.min(extent.startMs, extent.endMs);
  const endMs = Math.max(extent.startMs, extent.endMs);
  const startX = Math.min(extent.startX, extent.endX);
  const endX = Math.max(extent.startX, extent.endX);
  const width = endX - startX;
  if (!Number.isFinite(width) || width <= 0 || endMs <= startMs) return startMs;
  const ratio = Math.min(1, Math.max(0, (x - startX) / width));
  return startMs + ratio * (endMs - startMs);
}

/** Map a timestamp into the plot, clamped to the data extent. */
export function plotXAtTime(extent: TimeExtent, ms: number): number {
  const startMs = Math.min(extent.startMs, extent.endMs);
  const endMs = Math.max(extent.startMs, extent.endMs);
  const startX = Math.min(extent.startX, extent.endX);
  const endX = Math.max(extent.startX, extent.endX);
  const span = endMs - startMs;
  if (!Number.isFinite(span) || span <= 0) return startX;
  const clamped = Math.min(endMs, Math.max(startMs, ms));
  return startX + ((clamped - startMs) / span) * (endX - startX);
}

/**
 * The selected window for a horizontal drag. Short drags and a domain that
 * collapses to one instant return null so a click never changes the range.
 * `clientSpan` is the finger travel in CSS pixels, independent of SVG scale.
 */
export function selectionFromDrag({
  originX,
  currentX,
  clientSpan,
  extent,
  minDragPx = MIN_SELECTION_DRAG_PX,
}: {
  originX: number;
  currentX: number;
  clientSpan: number;
  extent: TimeExtent;
  minDragPx?: number;
}): TimeSelection | null {
  if (clientSpan < minDragPx) return null;
  const startMs = Math.round(timeAtPlotX(extent, originX));
  const endMs = Math.round(timeAtPlotX(extent, currentX));
  const start = Math.min(startMs, endMs);
  const end = Math.max(startMs, endMs);
  if (end <= start) return null;
  return { startMs: start, endMs: end };
}

/**
 * Bucket key of a bar time series. Categorical labels return null so those
 * charts never start a range selection. Timezone-less values are UTC, matching
 * the chart axis.
 */
function parseTimeSeriesKey(raw: string): number | null {
  const value = raw.trim();
  if (value === "") return null;
  const match = value.match(
    /^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?(Z|[+-]\d{2}:?\d{2})?)?$/,
  );
  if (!match) return null;
  const [, year, month, day, hour, minute, second, zone] = match;
  if (hour !== undefined && zone) {
    const parsed = new Date(value.replace(" ", "T"));
    return Number.isNaN(parsed.getTime()) ? null : parsed.getTime();
  }
  return Date.UTC(
    Number(year),
    Number(month) - 1,
    Number(day),
    hour === undefined ? 0 : Number(hour),
    minute === undefined ? 0 : Number(minute),
    second === undefined ? 0 : Number(second),
  );
}

/**
 * Width of one bucket, the smallest positive gap in the timestamps.
 * Duplicate and unordered values are ignored. A single instant has no bucket.
 */
function minimumBucketMs(times: readonly number[]): number | null {
  const sorted = times
    .filter((time) => Number.isFinite(time))
    .sort((left, right) => left - right);
  let step = Number.POSITIVE_INFINITY;
  for (let index = 1; index < sorted.length; index++) {
    const gap = sorted[index]! - sorted[index - 1]!;
    if (gap > 0 && gap < step) step = gap;
  }
  return Number.isFinite(step) ? step : null;
}

/**
 * Time extent for a bar series. Keys must be strictly ascending timestamps;
 * anything else is not a time series and gets no selection. The domain runs
 * from the first bucket through the end of the last one, so a drag that
 * covers the last bar includes that bucket. The pixel span is the left edge
 * of the first bar through the right edge of the last bar.
 */
export function timeExtentForKeys(
  keys: readonly string[],
  xAtIndex: (index: number) => number,
  bandwidth: number,
): TimeExtent | null {
  if (keys.length < 2 || bandwidth < 0) return null;
  const times: number[] = [];
  for (const key of keys) {
    const time = parseTimeSeriesKey(key);
    if (time === null) return null;
    times.push(time);
  }
  for (let index = 1; index < times.length; index++) {
    if (times[index]! <= times[index - 1]!) return null;
  }
  const step = minimumBucketMs(times);
  if (step === null) return null;
  const startX = xAtIndex(0);
  const endX = xAtIndex(keys.length - 1) + bandwidth;
  if (!(endX > startX)) return null;
  return {
    startMs: times[0]!,
    endMs: times[times.length - 1]! + step,
    startX,
    endX,
  };
}

/** Compact range label for the live selection pill. */
export function formatSelectionLabel(
  startMs: number,
  endMs: number,
  timeZone?: string,
): string {
  const from = new Date(Math.min(startMs, endMs));
  const to = new Date(Math.max(startMs, endMs));
  const year = new Intl.DateTimeFormat("en-US", { year: "numeric", timeZone });
  const date = new Intl.DateTimeFormat("en-US", {
    year: year.format(from) === year.format(to) ? undefined : "numeric",
    month: "short",
    day: "numeric",
    timeZone,
  });
  const time = new Intl.DateTimeFormat("en-US", {
    hour: "numeric",
    minute: "2-digit",
    timeZone,
  });
  if (date.format(from) === date.format(to)) {
    return `${date.format(from)}, ${time.format(from)} – ${time.format(to)}`;
  }
  return `${date.format(from)}, ${time.format(from)} – ${date.format(to)}, ${time.format(to)}`;
}
