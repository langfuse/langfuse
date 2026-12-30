// @vitest-environment node

import { describe, expect, it } from "vitest";

import { formatUsd } from "./formatUsd.pure";

describe("formatUsd adaptive style", () => {
  it("formats dashboard costs with cent precision", () => {
    expect(formatUsd(4.402973, { style: "adaptive" })).toBe("$4.40");
    expect(formatUsd(0.068415, { style: "adaptive" })).toBe("$0.07");
    expect(formatUsd(0.015427, { style: "adaptive" })).toBe("$0.02");
    expect(formatUsd(0, { style: "adaptive" })).toBe("$0.00");
  });

  it("keeps sub-cent costs visible instead of rounding them to $0.00", () => {
    expect(formatUsd(0.000601, { style: "adaptive" })).toBe("$0.000601");
  });

  it("uses cent precision from one cent up", () => {
    expect(formatUsd(0.01, { style: "adaptive" })).toBe("$0.01");
    // Three significant digits can still round up to a full cent.
    expect(formatUsd(0.009999, { style: "adaptive" })).toBe("$0.01");
  });

  it("stops widening at ten fraction digits", () => {
    expect(formatUsd(0.0000000001, { style: "adaptive" })).toBe(
      "$0.0000000001",
    );
    expect(formatUsd(0.00000000001, { style: "adaptive" })).toBe("$0.00");
  });

  it("formats missing and negative costs", () => {
    expect(formatUsd(undefined, { style: "adaptive" })).toBe("$0.00");
    expect(formatUsd(-0.000601, { style: "adaptive" })).toBe("-$0.000601");
    expect(formatUsd(-4.402973, { style: "adaptive" })).toBe("-$4.40");
  });
});

describe("formatUsd cents style", () => {
  it("rounds to cents and flags sub-cent costs instead of showing $0.00", () => {
    expect(formatUsd(0.36674048, { style: "cents" })).toBe("$0.37");
    expect(formatUsd(0.005, { style: "cents" })).toBe("$0.01");
    expect(formatUsd(0.0049, { style: "cents" })).toBe("<$0.01");
    expect(formatUsd(0, { style: "cents" })).toBe("$0.00");
  });

  it("keeps the sign on negative costs", () => {
    expect(formatUsd(-0.37, { style: "cents" })).toBe("-$0.37");
    expect(formatUsd(-0.0049, { style: "cents" })).toBe("-<$0.01");
  });
});

describe("formatUsd fraction digits", () => {
  it("uses two to six digits by default and allows custom precision", () => {
    expect(formatUsd(1)).toBe("$1.00");
    expect(formatUsd(1.2345678)).toBe("$1.234568");
    expect(formatUsd(1.2345678, { maximumFractionDigits: 4 })).toBe("$1.2346");
    expect(formatUsd(1, { minimumFractionDigits: 0 })).toBe("$1");
  });
});
