import { api } from "@/src/utils/api";

const POLL_MS = 5_000;
const ACTIVE = ["selecting", "summarizing", "fitting"] as const;
type ActivePhase = (typeof ACTIVE)[number];
const isActive = (status: string | undefined): status is ActivePhase =>
  ACTIVE.some((phase) => phase === status);

/** Pending built-in facet updates and a running backfill, polled while it runs. */
export function useTopicFacetUpdates(projectId: string) {
  const query = api.topics.facetUpdates.useQuery(
    { projectId },
    {
      refetchInterval: (state) =>
        isActive(state.state.data?.backfill?.status) ? POLL_MS : false,
    },
  );
  // Applied updates leave the pending list, so names come from all facets.
  const facets = api.topics.facets.useQuery({ projectId });
  const data = query.data;
  const backfill = data?.backfill;
  const progress =
    data && backfill && isActive(backfill.status)
      ? {
          facetNames: backfill.facetIds.map(
            (id) =>
              facets.data?.find((facet) => facet.id === id)?.name ?? "facet",
          ),
          mapCount: backfill.ruleIds.length,
          phase: backfill.status,
          done: backfill.done,
          total: backfill.total,
          deadlineAt: backfill.deadlineAt,
        }
      : null;
  return { progress, offerLabel: progress ? null : offerLabel(data?.updates) };
}

function offerLabel(
  updates: readonly { name: string; latestVersion: number }[] = [],
): string | null {
  if (updates.length === 0) return null;
  if (updates.length > 1) return `${updates.length} facet updates available`;
  return `${updates[0].name} v${updates[0].latestVersion} available`;
}
