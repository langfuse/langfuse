import { describe, expect, it } from "vitest";
import { formatNumber } from "./formatNumber.pure";

describe("formatNumber", () => {
  it("groups and pads standard numbers by default", () => {
    expect(formatNumber(1234)).toBe("1,234.00");
    expect(formatNumber()).toBe("0.00");
    expect(formatNumber(1234n)).toBe("1,234.00");
  });

  it("uses compact notation without padding by default", () => {
    expect(formatNumber(1000, { notation: "compact" })).toBe("1K");
    expect(formatNumber(1234, { notation: "compact" })).toBe("1.23K");
  });

  it("supports explicit precision in both notations", () => {
    expect(formatNumber(1.2, { minimumFractionDigits: 3 })).toBe("1.200");
    expect(formatNumber(123.45, { maximumFractionDigits: 0 })).toBe("123");
    expect(formatNumber(123.45, { maximumFractionDigits: 1 })).toBe("123.5");
    expect(
      formatNumber(1234, { notation: "compact", maximumFractionDigits: 1 }),
    ).toBe("1.2K");
  });
});
