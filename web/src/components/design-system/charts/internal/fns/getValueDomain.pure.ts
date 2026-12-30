export type ValueBounds = { min?: number; max?: number };

/** The value axis's extent before rounding: fitted to the values, padded around a flat series, kept inside `bounds`. */
export function getValueDomain(
  values: number[],
  { includeZero, bounds }: { includeZero: boolean; bounds?: ValueBounds },
): [number, number] {
  let min = Math.min(...values);
  let max = Math.max(...values);
  if (!Number.isFinite(min) || !Number.isFinite(max)) {
    min = 0;
    max = 1;
  } else if (min === max) {
    const padding = Math.max(Math.abs(min) * 0.1, 1);
    min -= padding;
    max += padding;
  }
  if (includeZero) {
    min = Math.min(0, min);
    max = Math.max(0, max);
  } else if (min < 0) max = Math.max(0, max);
  if (bounds?.min !== undefined) min = Math.max(bounds.min, min);
  if (bounds?.max !== undefined) max = Math.min(bounds.max, max);
  return [min, max];
}
