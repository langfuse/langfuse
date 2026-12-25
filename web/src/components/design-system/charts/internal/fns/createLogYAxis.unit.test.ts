import { createLogYAxis } from "./createLogYAxis.pure";

describe("createLogYAxis", () => {
  it("keeps zero and small values visible alongside multi-decade outliers", () => {
    const { scale, ticks } = createLogYAxis([0, 0.01, 1, 10_000], 5);

    expect(scale.constant()).toBe(0.01);
    expect(scale(0)).toBe(0);
    expect(scale(0.01)).toBeGreaterThan(0.04);
    expect(scale(1)).toBeGreaterThan(scale(0.01));
    expect(scale(10_000)).toBe(1);
    expect(ticks[0]).toBe(0);
    expect(ticks.at(-1)).toBe(10_000);
    expect(ticks.length).toBeLessThanOrEqual(5);
    for (const tick of ticks.slice(1)) {
      expect(Math.log10(tick)).toBeCloseTo(Math.round(Math.log10(tick)));
    }
  });

  it("uses round intermediate ticks when the data fits inside a decade", () => {
    const { scale, ticks } = createLogYAxis([3.12, 3.78], 5);

    expect(ticks).toEqual([3, 3.2, 3.4, 3.6, 3.8]);
    expect(scale(3.12)).toBeGreaterThan(0);
    expect(scale(3.78)).toBeLessThan(1);
  });

  it("uses signed decades and preserves zero when thinning ticks", () => {
    const { scale, ticks } = createLogYAxis([-1000, -10, 0.1, 10], 5);

    expect(ticks).toHaveLength(5);
    expect(ticks[0]).toBe(-1000);
    expect(ticks).toContain(0);
    expect(ticks.at(-1)).toBe(10);
    for (const tick of ticks.filter((tick) => tick !== 0)) {
      const exponent = Math.log10(Math.abs(tick));
      expect(exponent).toBeCloseTo(Math.round(exponent));
    }
    expect(scale(-1000)).toBe(0);
    expect(scale(-10)).toBeLessThan(scale(0));
    expect(scale(0)).toBeLessThan(scale(0.1));
  });

  it.each([[], [0, 0], [4, 4], [-0.03, -0.03], [NaN, Infinity]])(
    "returns a finite, non-degenerate axis for %j",
    (...values) => {
      const { scale, ticks } = createLogYAxis(values, 5);
      const [min, max] = scale.domain() as [number, number];

      expect(min).toBeLessThan(max);
      expect(ticks.length).toBeGreaterThan(1);
      expect([min, max, ...ticks].every(Number.isFinite)).toBe(true);
      expect(ticks.every((tick) => Number.isFinite(scale(tick)))).toBe(true);
    },
  );

  it("keeps zero and round ticks within a bounded fractional axis", () => {
    const { scale, ticks } = createLogYAxis([0.003, 0.017], 5, {
      includeZero: true,
      bounds: { min: 0, max: 1 },
    });

    expect(scale.domain()).toEqual([0, 0.02]);
    expect(ticks).toEqual([0, 0.005, 0.01, 0.015, 0.02]);
  });
});
