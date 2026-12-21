const SCROLL_OVERFLOW_EPSILON_PX = 2;
const MIN_UNCONDITIONAL_TOC_ITEMS = 3;
const TWO_ITEM_MIN_SPAN_PX = 900;
const TWO_ITEM_MIN_VIEWPORT_RATIO = 1.25;

export function shouldShowReportToc({
  itemCount,
  scrollHeight,
  clientHeight,
  verticalSpanPx,
}: {
  itemCount: number;
  scrollHeight: number;
  clientHeight: number;
  verticalSpanPx: number | null;
}): boolean {
  if (itemCount < 2) return false;
  if (
    clientHeight > 0 &&
    scrollHeight <= clientHeight + SCROLL_OVERFLOW_EPSILON_PX
  ) {
    return false;
  }
  if (itemCount >= MIN_UNCONDITIONAL_TOC_ITEMS) return true;
  if (verticalSpanPx === null) return false;

  const minDistancePx = Math.max(
    TWO_ITEM_MIN_SPAN_PX,
    clientHeight * TWO_ITEM_MIN_VIEWPORT_RATIO,
  );
  return verticalSpanPx >= minDistancePx;
}
