import type { FilterState } from "@langfuse/shared";
import type { ListEntry } from "@/src/features/navigate-detail-pages/DetailPageListsProvider";

/**
 * Prev/next for a list whose rows belong to traces.
 *
 * Groups are the distinct `navigationGroup`s in first-appearance order.
 * J and K land on the first row of the adjacent group, so interleaved
 * rows of concurrent traces do not bounce back to a trace already seen.
 *
 * Returns null when the list should keep stepping one row at a time: the
 * current row is missing, rows have no group, or every row shares one group
 * (a single trace, where the arrows still move between observations).
 */
export function traceGroupedNeighbors<T extends ListEntry>(
  entries: readonly T[],
  currentId: string,
): { previous: T | undefined; next: T | undefined } | null {
  const currentIndex = entries.findIndex((entry) => entry.id === currentId);
  if (currentIndex < 0) return null;

  const groupOf = (entry: T) => entry.navigationGroup || undefined;
  const currentGroup = groupOf(entries[currentIndex]);
  if (!currentGroup) return null;

  const groups: string[] = [];
  const firstRowOf = new Map<string, T>();
  for (const entry of entries) {
    const group = groupOf(entry);
    if (!group || firstRowOf.has(group)) continue;
    groups.push(group);
    firstRowOf.set(group, entry);
  }
  if (groups.length < 2) return null;

  const groupIndex = groups.indexOf(currentGroup);
  return {
    previous:
      groupIndex > 0 ? firstRowOf.get(groups[groupIndex - 1]) : undefined,
    next:
      groupIndex < groups.length - 1
        ? firstRowOf.get(groups[groupIndex + 1])
        : undefined,
  };
}

/** False when the table is already one root observation per row. */
export function stepsBetweenTraces(filters: FilterState): boolean {
  const rootsOnly = filters.some(
    (filter) =>
      filter.column === "isRootObservation" &&
      filter.type === "boolean" &&
      filter.operator === "=" &&
      filter.value === true,
  );
  return !rootsOnly;
}
