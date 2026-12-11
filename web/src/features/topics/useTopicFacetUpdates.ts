import { api } from "@/src/utils/api";

const POLL_MS = 5_000;
const ACTIVE = ["selecting", "summarizing", "fitting"] as const;
type ActivePhase = (typeof ACTIVE)[number];
const isActive = (status: string | undefined): status is ActivePhase =>
  ACTIVE.some((phase) => phase === status);

/** Pending built-in facet updates, the latest backfill and the update action, polled while a backfill runs. */
export function useTopicFacetUpdates(projectId: string) {
  const utils = api.useUtils();
  const query = api.topics.facetUpdates.useQuery(
    { projectId },
    {
      refetchInterval: (state) =>
        isActive(state.state.data?.backfill?.status) ? POLL_MS : false,
    },
  );
  // Applied updates leave the pending list, so names come from all facets.
  const facets = api.topics.facets.useQuery({ projectId });
  const apply = api.topics.applyFacetUpdates.useMutation({
    onSuccess: () =>
      Promise.all([
        utils.topics.facetUpdates.invalidate({ projectId }),
        utils.topics.facets.invalidate({ projectId }),
        utils.topics.maps.invalidate({ projectId }),
      ]),
  });
  const data = query.data;
  const backfill = data?.backfill;
  const facetNames = (backfill?.facetIds ?? []).map(
    (id) => facets.data?.find((facet) => facet.id === id)?.name ?? "facet",
  );
  const status =
    data && backfill
      ? {
          facetNames,
          mapCount: backfill.ruleIds.length,
          phase: backfill.status,
          done: backfill.done,
          total: backfill.total,
          endsAt: backfill.expectedEndAt ?? backfill.deadlineAt,
          error: backfill.error,
        }
      : null;
  // A clean finish needs no notice; failures stay visible while the record lasts.
  const backfillStatus =
    status && (isActive(status.phase) || status.error) ? status : null;
  return {
    data,
    error: query.error?.message ?? null,
    backfillStatus,
    offerLabel:
      backfillStatus && isActive(backfillStatus.phase)
        ? null
        : offerLabel(data?.updates),
    apply,
  };
}

function offerLabel(
  updates: readonly { name: string; latestVersion: number }[] = [],
): string | null {
  if (updates.length === 0) return null;
  if (updates.length > 1) return `${updates.length} facet updates available`;
  return `${updates[0].name} v${updates[0].latestVersion} available`;
}
