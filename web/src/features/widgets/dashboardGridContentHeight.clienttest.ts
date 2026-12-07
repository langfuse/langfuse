import { describe, expect, it } from "vitest";
import { utils, type Layout } from "react-grid-layout";
import {
  contentSizedGridLayout,
  contentSizedResizeRows,
  dashboardGridCompactType,
  persistedGridLayout,
} from "./dashboardGridContentHeight";
import { type DashboardPlacement } from "./components/DashboardGrid";

const placements: DashboardPlacement[] = [
  {
    id: "text",
    widgetId: "text",
    type: "widget",
    x: 0,
    y: 0,
    x_size: 12,
    y_size: 3,
  },
  {
    id: "left",
    widgetId: "left",
    type: "widget",
    x: 0,
    y: 3,
    x_size: 6,
    y_size: 6,
  },
  {
    id: "right",
    widgetId: "right",
    type: "widget",
    x: 6,
    y: 3,
    x_size: 6,
    y_size: 6,
  },
];

const engine = utils as unknown as {
  compact(
    layout: Layout[],
    compactType: "vertical" | null,
    cols: number,
  ): Layout[];
  moveElement(
    layout: Layout[],
    item: Layout,
    x: number,
    y: number,
    userAction: boolean,
    preventCollision: boolean,
    compactType: "vertical" | null,
    cols: number,
    allowOverlap: boolean,
  ): Layout[];
};

describe("content-sized Markdown grid rows", () => {
  it("keeps neighboring widgets in place when the drag engine snaps a stationary pointer", () => {
    const original = contentSizedGridLayout(
      placements,
      { text: 98 },
      64.3125,
      12,
    );
    let layout: Layout[] = original.map((item) => ({ ...item }));
    const pointerY = Math.round(layout[2]!.y);
    for (let tick = 0; tick < 10; tick++) {
      const dragged = layout.find((item) => item.i === "right")!;
      layout = engine.compact(
        engine.moveElement(
          layout,
          dragged,
          6,
          pointerY,
          true,
          false,
          dashboardGridCompactType,
          12,
          false,
        ),
        dashboardGridCompactType,
        12,
      );
    }
    expect(layout.map(({ i, x, y, w, h }) => ({ i, x, y, w, h }))).toEqual(
      original,
    );
  });
  it("reflows charts to the exact content height and preserves integer placements after layout edits", () => {
    for (const contentHeight of [93, 363]) {
      const layout = contentSizedGridLayout(
        placements,
        { text: contentHeight },
        58,
        12,
      );
      const text = layout[0]!;
      expect(text.h * 70 - 12).toBe(contentHeight);
      expect(layout[1]!.y).toBe(text.h);
      expect(layout[2]!.y).toBe(text.h);
      expect(
        persistedGridLayout(placements, layout, new Set(["text"])),
      ).toEqual(placements);

      const resized = layout.map((item) =>
        item.i === "left" ? { ...item, h: 7 } : item,
      );
      expect(
        persistedGridLayout(placements, resized, new Set(["text"]))[1],
      ).toEqual({ ...placements[1], y_size: 7 });
    }
    const moved = [
      { i: "left", x: 0, y: 0, w: 6, h: 6 },
      { i: "right", x: 6, y: 0, w: 6, h: 6 },
      { i: "text", x: 0, y: 6, w: 12, h: 1.5 },
    ];
    const saved = persistedGridLayout(placements, moved, new Set(["text"]));
    expect(saved.map((item) => item.y)).toEqual([6, 0, 0]);
    expect(saved[0]!.y_size).toBe(3);

    const narrowed = moved.map((item) =>
      item.i === "text" ? { ...item, w: 6, h: 4 } : item,
    );
    expect(
      persistedGridLayout(placements, narrowed, new Set(["text"]))[0],
    ).toMatchObject({ x_size: 6, y_size: 4 });
  });
  it("holds the text height at full width, lets a narrowed text card be one row and keeps charts at two", () => {
    const layout = contentSizedGridLayout(placements, { text: 40 }, 58, 12);
    const text = layout[0]!;
    // The resize engine rounds the dragged size to whole rows.
    const dragged = { ...text, w: 6, h: Math.round(text.h) };
    const narrowed = engine.compact(
      layout.map((item) => {
        if (item.i === "text")
          return { ...dragged, h: contentSizedResizeRows(dragged, text.h) };
        return item.i === "right" ? { ...item, h: 1 } : item;
      }),
      dashboardGridCompactType,
      12,
    );
    const saved = persistedGridLayout(placements, narrowed, new Set(["text"]));
    expect(saved[0]).toMatchObject({ x_size: 6, y_size: 1 });
    expect(saved.find((item) => item.id === "left")!.y).toBe(1);
    expect(saved.find((item) => item.id === "right")!.y_size).toBe(2);

    // A text card that is already narrow is known by id, not by its row.
    const narrowText = narrowed.map((item) =>
      item.i === "left" ? { ...item, h: 1 } : item,
    );
    expect(
      persistedGridLayout(
        placements,
        narrowText,
        new Set(["text"]),
        new Set(["left"]),
      ).find((item) => item.id === "left")!.y_size,
    ).toBe(1);

    // Saved at one row, it stays one row while it is not yet known as a text card.
    const oneRow = placements.map((item) =>
      item.id === "left" ? { ...item, y_size: 1 } : item,
    );
    expect(
      persistedGridLayout(oneRow, narrowText, new Set(["text"])).find(
        (item) => item.id === "left",
      )!.y_size,
    ).toBe(1);

    expect(contentSizedResizeRows({ w: 12, h: 4 }, text.h)).toBe(text.h);
  });
});
