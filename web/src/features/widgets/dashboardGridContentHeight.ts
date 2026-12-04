import { type DashboardPlacement } from "./components/DashboardGrid";

// Vertical compaction settles collisions against content-sized rows during dragging.
export const dashboardGridCompactType = "vertical" as const;

type GridItem = { i: string; x: number; y: number; w: number; h: number };

const MIN_CARD_ROWS = 2;

/** Rows of a content-sized row while it is resized: its text height at full width, an ordinary card once narrowed. */
export function contentSizedResizeRows(
  item: Pick<GridItem, "w" | "h">,
  contentRows: number,
): number {
  return item.w === 12 ? contentRows : Math.max(MIN_CARD_ROWS, item.h);
}

/** Markdown uses measured pixels while charts retain their saved grid sizing. */
export function contentSizedGridLayout(
  widgets: DashboardPlacement[],
  contentHeights: Record<string, number>,
  rowHeight: number,
  gap: number,
): GridItem[] {
  const textRows = widgets.flatMap((widget) => {
    const height = contentHeights[widget.id];
    if (widget.type !== "widget" || widget.x_size !== 12 || !height) return [];
    return [{ widget, rows: (height + gap) / (rowHeight + gap) }];
  });
  return widgets.map((widget) => ({
    i: widget.id,
    x: widget.x,
    y:
      widget.y +
      textRows.reduce(
        (offset, text) =>
          text.widget.y + text.widget.y_size <= widget.y
            ? offset + text.rows - text.widget.y_size
            : offset,
        0,
      ),
    w: widget.x_size,
    h:
      textRows.find((text) => text.widget.id === widget.id)?.rows ??
      widget.y_size,
  }));
}

/** Measured heights are viewport-specific; persist only ordinary grid rows. */
export function persistedGridLayout(
  widgets: DashboardPlacement[],
  layout: GridItem[],
  contentSizedIds: ReadonlySet<string>,
): DashboardPlacement[] {
  // A content-sized row that was resized below full width becomes an ordinary card.
  const staysContentSized = (item: GridItem) =>
    contentSizedIds.has(item.i) && item.w === 12;
  const textRows = layout.flatMap((item) => {
    const widget = widgets.find((candidate) => candidate.id === item.i);
    return staysContentSized(item) && widget
      ? [{ item, savedRows: widget.y_size }]
      : [];
  });
  return widgets.map((widget) => {
    const item = layout.find((candidate) => candidate.i === widget.id);
    if (!item) return widget;
    const rowOffset = textRows.reduce(
      (offset, text) =>
        text.item.i !== item.i && text.item.y + text.item.h <= item.y + 1e-6
          ? offset + text.savedRows - text.item.h
          : offset,
      0,
    );
    return {
      ...widget,
      x: item.x,
      y: Math.max(0, Math.round(item.y + rowOffset)),
      x_size: item.w,
      y_size: staysContentSized(item)
        ? widget.y_size
        : Math.max(MIN_CARD_ROWS, Math.round(item.h)),
    };
  });
}
