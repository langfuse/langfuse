/** Distributes 100 percentage points evenly across `count` targets, assigning any remainder to the first targets. */
export function distributeVirtualModelWeights(count: number): number[] {
  if (count <= 0) return [];
  const base = Math.floor(100 / count);
  const remainder = 100 - base * count;
  return Array.from(
    { length: count },
    (_, index) => base + (index < remainder ? 1 : 0),
  );
}
