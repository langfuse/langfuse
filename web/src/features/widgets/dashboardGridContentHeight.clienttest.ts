import { describe, expect, it } from "vitest";
import {
  contentSizedGridLayout,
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

describe("content-sized Markdown grid rows", () => {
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
  });
});
