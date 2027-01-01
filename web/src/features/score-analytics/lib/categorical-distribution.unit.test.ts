import { describe, expect, it } from "vitest";
import {
  buildCategoricalDistributionChartData,
  calculateUnmatchedScore2Distribution,
} from "./categorical-distribution";

describe("categorical score distributions", () => {
  const categories = ["0", "null", ""];
  const matched = [
    { score1Category: "0", score2Stack: "null", count: 2 },
    { score1Category: "null", score2Stack: "0", count: 3 },
    { score1Category: "", score2Stack: "", count: 1 },
  ];
  const stackedDistribution = [
    ...matched,
    { score1Category: "0", score2Stack: "__unmatched__", count: 1 },
  ];

  it("only adds genuinely unmatched score2 counts", () => {
    expect(
      calculateUnmatchedScore2Distribution(
        [
          { binIndex: 0, count: 4 },
          { binIndex: 1, count: 2 },
          { binIndex: 2, count: 1 },
        ],
        stackedDistribution,
        categories,
      ),
    ).toEqual([
      { score1Category: "__unmatched__", score2Stack: "0", count: 1 },
    ]);
  });

  it("keeps numeric-looking category labels separate from the no-match series", () => {
    const { data, series } = buildCategoricalDistributionChartData({
      stackedDistribution,
      score2Categories: categories,
      colors: {},
    });

    expect(series.map(({ id, label }) => ({ id, label }))).toEqual([
      { id: "", label: "" },
      { id: "0", label: "0" },
      { id: "null", label: "null" },
      { id: "__unmatched__", label: "no match" },
    ]);
    expect(data).toEqual([
      { key: "", values: { "": 1, "0": 0, null: 0, __unmatched__: 0 } },
      { key: "0", values: { "": 0, "0": 0, null: 2, __unmatched__: 1 } },
      { key: "null", values: { "": 0, "0": 3, null: 0, __unmatched__: 0 } },
    ]);
  });
});
