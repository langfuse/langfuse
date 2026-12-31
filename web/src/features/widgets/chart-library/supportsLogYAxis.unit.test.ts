import { supportsLogYAxis } from "./supportsLogYAxis.pure";

it("only enables numeric continuous-Y widget types, not stacked or normalized charts", () => {
  expect(supportsLogYAxis("LINE_TIME_SERIES")).toBe(true);
  expect(supportsLogYAxis("AREA_TIME_SERIES")).toBe(true);
  expect(supportsLogYAxis("VERTICAL_BAR")).toBe(true);
  expect(supportsLogYAxis("BAR_TIME_SERIES")).toBe(false);
  expect(supportsLogYAxis("LINE_TIME_SERIES", true)).toBe(false);
  expect(supportsLogYAxis("HORIZONTAL_BAR")).toBe(false);
  expect(supportsLogYAxis("PIE")).toBe(false);
  expect(supportsLogYAxis("NUMBER")).toBe(false);
  expect(supportsLogYAxis("HISTOGRAM")).toBe(false);
  expect(supportsLogYAxis("PIVOT_TABLE")).toBe(false);
  expect(supportsLogYAxis(undefined)).toBe(false);
});
