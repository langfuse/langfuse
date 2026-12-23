import { symlogSingleBarAxis } from "./symlogSingleBarAxis.pure";

it("draws the smallest multi-decade symlog bar above zero", () => {
  const values = [5, 50, 5000];
  const min = Math.min(...values);
  const { scale, baselineValue } = symlogSingleBarAxis(values, 5);
  scale.range([180, 16]);
  const baseline = scale(baselineValue);
  const smallest = Math.abs(scale(min) - baseline);
  const largest = Math.abs(scale(Math.max(...values)) - baseline);

  expect(scale.domain()[0]).toBeLessThanOrEqual(0);
  expect(baselineValue).toBe(0);
  expect(baseline).toBeGreaterThanOrEqual(16);
  expect(baseline).toBeLessThanOrEqual(180);
  expect(smallest).toBeGreaterThan(0);
  expect(smallest).toBeLessThan(largest);
});
