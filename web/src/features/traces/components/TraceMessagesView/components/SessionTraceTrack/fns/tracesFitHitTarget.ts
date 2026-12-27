const TRACE_HIT_TARGET_PX = 8;

/** Every piece keeps its padding on both sides; the traces share what is left. */
export function tracesFitHitTarget(
  pieceWidths: readonly number[],
  traceWidths: readonly number[],
  trackPx: number,
  cellPaddingPx: number,
) {
  const flexible = trackPx - 2 * cellPaddingPx * pieceWidths.length;
  if (flexible <= 0) return false;
  const total = pieceWidths.reduce((sum, width) => sum + width, 0);
  if (total <= 0) return false;
  return traceWidths.every(
    (width) => (width / total) * flexible >= TRACE_HIT_TARGET_PX,
  );
}
