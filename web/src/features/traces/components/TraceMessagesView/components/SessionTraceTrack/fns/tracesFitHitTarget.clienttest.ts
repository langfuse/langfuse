import { describe, expect, it } from "vitest";
import { tracesFitHitTarget } from "./tracesFitHitTarget";

describe("tracesFitHitTarget", () => {
  it("takes the padding of every piece off the track before sharing it", () => {
    const widths = Array.from({ length: 36 }, () => 1);
    expect(tracesFitHitTarget(widths, widths, 360, 1)).toBe(true);
    expect(tracesFitHitTarget(widths, widths, 359, 1)).toBe(false);
  });
});
