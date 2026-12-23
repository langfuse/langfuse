import { createLogYAxis } from "./createLogYAxis.pure";

/**
 * Symlog axis for a vertical bar chart. Zero stays in the domain and bars
 * grow from zero, so the shortest positive bar is drawn.
 */
export function symlogSingleBarAxis(values: number[], maxYTicks: number) {
  const axis = createLogYAxis(values, maxYTicks, { includeZero: true });
  return { ...axis, baselineValue: 0 };
}
