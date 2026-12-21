// @vitest-environment node

import { describe, expect, it } from "vitest";
import { type DataPoint } from "./chart-props";
import {
  numberTileBandError,
  prepareBigNumber,
  thresholdsFromBands,
} from "./prepareBigNumber";

const point = (metric: DataPoint["metric"]): DataPoint => ({
  metric,
  dimension: undefined,
  time_dimension: undefined,
});

describe("prepareBigNumber", () => {
  it("colours a total from chart thresholds and keeps a missing measurement neutral", () => {
    const higher = thresholdsFromBands("higher-is-better", 0.75, 0.6);
    const lower = thresholdsFromBands("lower-is-better", 0.75, 0.9);

    for (const [metric, thresholds, label, color] of [
      [0.8, higher, "Healthy", "green"],
      [0.75, higher, "Healthy", "green"],
      [0.67, higher, "Warning", "amber"],
      [0.6, higher, "Warning", "amber"],
      [0.59, higher, "Critical", "red"],
      [0, higher, "Critical", "red"],
      [0.7, lower, "Healthy", "green"],
      [0.75, lower, "Healthy", "green"],
      [0.8, lower, "Warning", "amber"],
      [0.9, lower, "Warning", "amber"],
      [0.91, lower, "Critical", "red"],
    ] as const) {
      expect.soft(prepareBigNumber([point(metric)], thresholds)).toEqual({
        value: metric,
        status: { label, color },
      });
    }

    for (const metric of [null, Number.NaN, Infinity, -Infinity]) {
      expect.soft(prepareBigNumber([point(metric)], higher)).toBeNull();
    }
    expect
      .soft(prepareBigNumber([], higher))
      .toEqual({ value: 0, status: null });
    expect
      .soft(prepareBigNumber([point(0)]))
      .toEqual({ value: 0, status: null });
    expect
      .soft(prepareBigNumber([point(0.4), point(0.4)], higher))
      .toEqual({ value: 0.8, status: { label: "Healthy", color: "green" } });
    expect
      .soft(
        numberTileBandError(thresholdsFromBands("higher-is-better", 0.6, 0.9)),
      )
      .toBe("Critical must be below warning when higher values are better.");
    expect.soft(numberTileBandError(higher)).toBeNull();
  });
});
