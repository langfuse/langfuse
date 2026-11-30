// @vitest-environment node

import { outlierStripFilters } from "@/src/features/scores-chart-view/fns/outlierStripFilters";

describe("outlierStripFilters", () => {
  it("allows an empty filter state", () => {
    expect(outlierStripFilters([])).toBe(true);
  });

  it("allows filters on scores-numeric dimensions", () => {
    expect(
      outlierStripFilters([
        { column: "name", type: "string", operator: "=", value: "accuracy" },
        { column: "source", type: "string", operator: "=", value: "API" },
      ]),
    ).toBe(true);
  });

  it("disallows a presence (null) filter", () => {
    expect(
      outlierStripFilters([
        { column: "comment", type: "null", operator: "is null", value: "" },
      ]),
    ).toBe(false);
  });

  it("disallows a filter with no scores-numeric dimension", () => {
    expect(
      outlierStripFilters([
        {
          column: "stringValue",
          type: "string",
          operator: "=",
          value: "x",
        },
      ]),
    ).toBe(false);
  });
});
