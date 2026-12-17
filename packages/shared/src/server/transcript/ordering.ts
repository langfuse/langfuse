import type { TranscriptObservation } from "./types";

export type OrderedObservation = TranscriptObservation & {
  nestingLevel: number;
};

const observationKey = (traceId: string | null, id: string) =>
  `${traceId}:${id}`;

/**
 * Order observations the way the trace tree walks them: depth first, with
 * roots and siblings by start time. Mirrors the web tree builder's rules: one
 * row per trace and id where the earliest start wins, and a row whose parent
 * is not in the same trace becomes a root. For a flat trace this is plain
 * start-time order.
 */
export function orderObservations<T extends TranscriptObservation>(
  observations: T[],
): Array<T & { nestingLevel: number }> {
  const byKey = new Map<string, T>();
  for (const observation of observations) {
    const key = observationKey(observation.traceId, observation.id);
    const existing = byKey.get(key);
    if (!existing || observation.startTime < existing.startTime) {
      byKey.set(key, observation);
    }
  }

  const children = new Map<string | null, T[]>();
  for (const observation of byKey.values()) {
    const parentKey =
      observation.parentObservationId === null
        ? null
        : observationKey(observation.traceId, observation.parentObservationId);
    const group = parentKey !== null && byKey.has(parentKey) ? parentKey : null;
    children.set(group, [...(children.get(group) ?? []), observation]);
  }

  const byStartTime = (a: T, b: T) =>
    a.startTime.getTime() - b.startTime.getTime();
  const ordered: Array<T & { nestingLevel: number }> = [];
  const visited = new Set<string>();
  const walk = (parentKey: string | null, nestingLevel: number) => {
    for (const observation of (children.get(parentKey) ?? []).sort(
      byStartTime,
    )) {
      const key = observationKey(observation.traceId, observation.id);
      if (visited.has(key)) continue;
      visited.add(key);
      ordered.push({ ...observation, nestingLevel });
      walk(key, nestingLevel + 1);
    }
  };
  walk(null, 0);
  // Rows inside a parent cycle are unreachable from any root; keep them.
  for (const observation of [...byKey.values()].sort(byStartTime)) {
    if (!visited.has(observationKey(observation.traceId, observation.id)))
      ordered.push({ ...observation, nestingLevel: 0 });
  }
  return ordered;
}
