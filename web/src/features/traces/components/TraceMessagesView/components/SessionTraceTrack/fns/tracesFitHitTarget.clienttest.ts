import { describe, expect, it } from "vitest";
import { layoutTraceHitBoxes } from "./layoutTraceHitBoxes";
import { tracesFitHitTarget } from "./tracesFitHitTarget";

describe("tracesFitHitTarget", () => {
  it("counts padding and the pill inset, not a separator between every piece", () => {
    const widths = Array.from({ length: 36 }, () => 1);
    expect(tracesFitHitTarget(widths, widths, 364)).toBe(true);
    expect(tracesFitHitTarget(widths, widths, 360)).toBe(false);
  });

  it("lets a wide trace meet the hit target when another trace does not", () => {
    const pieces = [
      { width: 40, traceIndex: 0 },
      { width: 20, traceIndex: null },
      { width: 1, traceIndex: 1 },
      { width: 20, traceIndex: null },
      { width: 40, traceIndex: 2 },
    ];
    const boxes = layoutTraceHitBoxes(pieces, 400);
    expect(boxes.map((box) => box.meetsTarget)).toEqual([true, true, true]);
    expect(boxes[1].end - boxes[1].start).toBeGreaterThanOrEqual(8);
    expect(boxes[1].start).toBeGreaterThanOrEqual(boxes[0].end - 0.01);
    expect(boxes[1].end).toBeLessThanOrEqual(boxes[2].start + 0.01);
  });

  it("keeps adjacent pills that cannot each reach 8px on their own boxes", () => {
    const pieces = Array.from({ length: 40 }, (_, index) => ({
      width: 1,
      traceIndex: index,
    }));
    const boxes = layoutTraceHitBoxes(pieces, 200);
    expect(boxes.every((box) => !box.meetsTarget)).toBe(true);
    expect(boxes[0].start).toBeGreaterThanOrEqual(0);
    expect(boxes[1].start).toBeGreaterThanOrEqual(boxes[0].end - 0.01);
  });
});
