// @vitest-environment node

import { describe, expect, it } from "vitest";

import { formatCost } from "./formatCost.pure";

describe("formatCost", () => {
  it("formats dashboard costs with cent precision", () => {
    expect(formatCost(4.402973)).toBe("$4.40");
    expect(formatCost(0.068415)).toBe("$0.07");
    expect(formatCost(0.015427)).toBe("$0.02");
    expect(formatCost(0)).toBe("$0.00");
  });

  it("keeps sub-cent costs visible instead of rounding them to $0.00", () => {
    expect(formatCost(0.000601)).toBe("$0.000601");
  });

  it("uses cent precision from one cent up", () => {
    expect(formatCost(0.01)).toBe("$0.01");
    // Three significant digits can still round up to a full cent.
    expect(formatCost(0.009999)).toBe("$0.01");
  });

  it("stops widening at ten fraction digits", () => {
    expect(formatCost(0.0000000001)).toBe("$0.0000000001");
    expect(formatCost(0.00000000001)).toBe("$0.00");
  });

  it("formats missing and negative costs", () => {
    expect(formatCost(undefined)).toBe("$0.00");
    expect(formatCost(-0.000601)).toBe("-$0.000601");
    expect(formatCost(-4.402973)).toBe("-$4.40");
  });
});
