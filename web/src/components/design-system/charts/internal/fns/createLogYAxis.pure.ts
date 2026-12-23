import { scaleLinear, scaleSymlog } from "d3-scale";
import { type ValueBounds } from "./getValueDomain.pure";

function decade(exponent: number) {
  return Number(`1e${exponent}`);
}

function limitTicks(
  ticks: number[],
  count: number,
  scale: ReturnType<typeof scaleSymlog<number, number>>,
) {
  if (ticks.length <= count) return ticks;
  const first = ticks[0]!;
  const last = ticks[ticks.length - 1]!;
  const selected = new Set([first, last]);
  if (first < 0 && last > 0 && ticks.includes(0)) {
    if (count === 2) selected.delete(scale(0) > 0.5 ? last : first);
    selected.add(0);
  }
  const positions = ticks.map((tick) => scale(tick));
  for (let remaining = count - selected.size; remaining > 0; remaining--) {
    const selectedPositions = [...selected].map((tick) => scale(tick));
    let farthest = -1;
    let nextTick = first;
    for (const [index, tick] of ticks.entries()) {
      if (selected.has(tick)) continue;
      const distance = Math.min(
        ...selectedPositions.map((position) =>
          Math.abs(position - positions[index]!),
        ),
      );
      if (distance > farthest) {
        farthest = distance;
        nextTick = tick;
      }
    }
    selected.add(nextTick);
  }
  return ticks.filter((tick) => selected.has(tick));
}

export function createLogYAxis(
  values: Iterable<number>,
  maxTicks: number,
  {
    includeZero = false,
    bounds,
  }: { includeZero?: boolean; bounds?: ValueBounds } = {},
) {
  let min = Infinity;
  let max = -Infinity;
  let smallestMagnitude = Infinity;
  for (const value of values) {
    if (!Number.isFinite(value)) continue;
    min = Math.min(min, value);
    max = Math.max(max, value);
    if (value !== 0)
      smallestMagnitude = Math.min(smallestMagnitude, Math.abs(value));
  }
  if (min === Infinity || (min === 0 && max === 0)) {
    min = 0;
    max = 1;
  } else if (min === max) {
    const padding = Math.max(Math.abs(min) / 10, Number.MIN_VALUE);
    min = Math.max(-Number.MAX_VALUE, min - padding);
    max = Math.min(Number.MAX_VALUE, max + padding);
  }
  if (includeZero) {
    min = Math.min(0, min);
    max = Math.max(0, max);
  }
  min = Math.max(bounds?.min ?? -Infinity, min);
  max = Math.min(bounds?.max ?? Infinity, max);
  if (min >= max) {
    min = bounds?.min ?? Math.min(0, max - 1);
    max = bounds?.max ?? Math.max(1, min + 1);
  }

  const largestMagnitude = Math.max(Math.abs(min), Math.abs(max));
  const firstExponent = Number.isFinite(smallestMagnitude)
    ? Math.floor(Math.log10(smallestMagnitude))
    : 0;
  const lastExponent = Math.floor(Math.log10(largestMagnitude));
  const count = Math.max(2, maxTicks);
  const ticks: number[] = [];
  if (lastExponent - firstExponent >= 2) {
    for (let exponent = firstExponent; exponent <= lastExponent; exponent++) {
      const magnitude = decade(exponent);
      if (magnitude === 0) continue;
      if (min <= magnitude && magnitude <= max) ticks.push(magnitude);
      if (min <= -magnitude && -magnitude <= max) ticks.push(-magnitude);
    }
  }
  if (min <= 0 && max >= 0) ticks.push(0);
  if (ticks.length < 2 || lastExponent - firstExponent < 2) {
    const linear = scaleLinear()
      .domain([min, max])
      .nice(count - 1);
    const [niceMin, niceMax] = linear.domain() as [number, number];
    if (Number.isFinite(niceMin) && Number.isFinite(niceMax)) {
      min = Math.max(bounds?.min ?? -Infinity, niceMin);
      max = Math.min(bounds?.max ?? Infinity, niceMax);
    }
    ticks.splice(
      0,
      ticks.length,
      ...linear.domain([min, max]).ticks(count - 1),
    );
    if (ticks.length < 2) ticks.splice(0, ticks.length, min, max);
  }

  const constant = Math.max(
    decade(firstExponent),
    (largestMagnitude / Number.MAX_VALUE) * 2,
    Number.MIN_VALUE,
  );
  const scale = scaleSymlog().constant(constant).domain([min, max]);
  return {
    scale,
    ticks: limitTicks(
      ticks.sort((left, right) => left - right),
      count,
      scale,
    ),
  };
}
