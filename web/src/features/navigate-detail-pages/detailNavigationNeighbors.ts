import type { FilterState } from "@langfuse/shared";
import type { ListEntry } from "@/src/features/navigate-detail-pages/DetailPageListsProvider";

/**
 * Prev/next for a list whose rows belong to traces.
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

  const seen = new Set<string>();
  for (const entry of entries) {
    const group = groupOf(entry);
    if (!group) continue;
    seen.add(group);
    if (seen.size > 1) break;
  }
  if (seen.size < 2) return null;

  let previous: T | undefined;
  for (let index = currentIndex - 1; index >= 0; index--) {
    if (groupOf(entries[index]) !== currentGroup) {
      previous = entries[index];
      break;
    }
  }

  let next: T | undefined;
  for (let index = currentIndex + 1; index < entries.length; index++) {
    if (groupOf(entries[index]) !== currentGroup) {
      next = entries[index];
      break;
    }
  }

  return { previous, next };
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

/** Trace id to step by, or none when each row is already a root observation. */
export function observationNavigationGroup(
  traceId: string | null | undefined,
  filters: FilterState,
): string | undefined {
  if (!traceId || !stepsBetweenTraces(filters)) return undefined;
  return traceId;
}
