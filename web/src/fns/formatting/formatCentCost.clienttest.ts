// @vitest-environment node

import { describe, expect, it } from "vitest";

import { formatCentCost } from "./formatCentCost.pure";

describe("formatCentCost", () => {
  it("rounds to cents and flags sub-cent costs instead of showing $0.00", () => {
    expect(formatCentCost(0.36674048)).toBe("$0.37");
    expect(formatCentCost(0.005)).toBe("$0.01");
    expect(formatCentCost(0.0049)).toBe("<$0.01");
    expect(formatCentCost(0)).toBe("$0.00");
  });

  it("keeps the sign on negative costs", () => {
    expect(formatCentCost(-0.37)).toBe("-$0.37");
    expect(formatCentCost(-0.0049)).toBe("-<$0.01");
  });
});
