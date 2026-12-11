const TRACE_HIT_TARGET_PX = 8;
const TRACK_PADDING_PX = 4;
const PILL_INSET_PX = 2;

function tracePillPx(width: number, total: number, trackPx: number) {
  const inner = trackPx - TRACK_PADDING_PX;
  if (inner <= 0 || total <= 0 || width <= 0) return 0;
  return (width / total) * inner - PILL_INSET_PX;
}

/** True only when every trace pill is at least the hit target. */
export function tracesFitHitTarget(
  pieceWidths: readonly number[],
  traceWidths: readonly number[],
  trackPx: number,
) {
  const total = pieceWidths.reduce((sum, width) => sum + width, 0);
  if (
    trackPx - TRACK_PADDING_PX <= 0 ||
    pieceWidths.length === 0 ||
    total <= 0
  ) {
    return false;
  }
  return traceWidths.every(
    (width) => tracePillPx(width, total, trackPx) >= TRACE_HIT_TARGET_PX,
  );
}
