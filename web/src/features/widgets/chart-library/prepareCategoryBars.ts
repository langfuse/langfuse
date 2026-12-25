import { type DataPoint } from "@/src/features/widgets/chart-library/chart-props";
import { seriesFillColor } from "@/src/features/widgets/chart-library/seriesColors";

/**
 * How many bars a colour can still IDENTIFY. The chart palette holds 8 slots and
 * `seriesFillColor` cycles them, so from the ninth bar on two bars share a colour
 * and a swatch names nothing — a legend built on it would be actively wrong
 * about which bar is which. Past the limit we colour every bar alike and leave
 * identity to the tooltip, rather than shipping a legend that lies.
 * (ARCHITECTURE.md V6: colour is identity, and the palette is bounded.)
 * @internal
 */
export const CATEGORY_COLOR_LIMIT = 8;

/** True while each category can have a palette colour that still names it. */
export function categoriesFitPalette(count: number) {
  return count > 0 && count <= CATEGORY_COLOR_LIMIT;
}

type CategoryBarRow = DataPoint & { fill?: string };

export type CategoryBars = {
  /**
   * Rows carrying a `fill` when colour can identify. The widget adapter passes
   * the same colour to the bar and tooltip, so they match the legend.
   */
  rows: CategoryBarRow[];
  /** One entry per bar, in bar order — empty when colour cannot identify. */
  legend: { category: string; color: string }[];
  /** Distinct categories, so a caller can say so when there is no legend. */
  total: number;
};

/**
 * Preparer (data -> visualiser seam): decides whether a bar chart's categorical
 * axis can be identified by colour, and if so assigns the colours and the
 * legend that reads them back — one derivation, so swatch and fill are the same
 * value rather than two lookups that agree by luck.
 *
 * Colour is keyed by a category's FIRST appearance, not by row index, so two
 * rows of the same category always share a colour.
 *
 * Pure and side-effect free — see ARCHITECTURE.md.
 */
export function prepareCategoryBars(data: DataPoint[]): CategoryBars {
  const order = new Map<string, number>();
  for (const point of data) {
    const category = point.dimension;
    if (category === undefined || order.has(category)) continue;
    order.set(category, order.size);
  }

  const total = order.size;
  if (!categoriesFitPalette(total)) {
    return { rows: data, legend: [], total };
  }

  return {
    rows: data.map((point) =>
      point.dimension === undefined
        ? point
        : { ...point, fill: seriesFillColor(order.get(point.dimension) ?? 0) },
    ),
    legend: Array.from(order, ([category, index]) => ({
      category,
      color: seriesFillColor(index),
    })),
    total,
  };
}
