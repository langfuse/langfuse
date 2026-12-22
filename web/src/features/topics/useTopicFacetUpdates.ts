import { useCallback, useRef } from "react";
import { api } from "@/src/utils/api";
import {
  FACET_UPDATE_TARGET_VERSION,
  facetUpdateAppliedProperties,
} from "./topicsAnalytics";
import { useTopicsCapture } from "./useTopicsCapture";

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
  const capture = useTopicsCapture();
  const data = query.data;
  const offered =
    data?.updates.filter(
      (update) => update.latestVersion === FACET_UPDATE_TARGET_VERSION,
    ) ?? [];
  const { offerRef, recordDialogOpen } = useFacetUpdateOffer(
    offered.length,
    capture,
  );
  const apply = api.topics.applyFacetUpdates.useMutation({
    // Snapshot the selection before a refetch can remove the pending versions.
    onMutate: ({ facetIds }) => ({
      facetCount: offered.filter(({ facetId }) => facetIds.includes(facetId))
        .length,
    }),
    onSuccess: (result, input, context) => {
      if (context && context.facetCount > 0) {
        capture(
          "topics:facet_update_applied",
          facetUpdateAppliedProperties(input, result, context.facetCount),
        );
      }
      return Promise.all([
        utils.topics.facetUpdates.invalidate({ projectId }),
        utils.topics.facets.invalidate({ projectId }),
        utils.topics.maps.invalidate({ projectId }),
      ]);
    },
  });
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
    offerRef,
    recordDialogOpen,
    error: query.error?.message ?? null,
    backfillStatus,
    offerLabel:
      backfillStatus && isActive(backfillStatus.phase)
        ? null
        : offerLabel(data?.updates),
    apply,
  };
}

/** The same offer can move between the header and map strips, including hidden mobile controls. */
function useFacetUpdateOffer(
  facetCount: number,
  capture: ReturnType<typeof useTopicsCapture>,
) {
  const seen = useRef(false);
  const recordView = useCallback(() => {
    if (seen.current || facetCount === 0) return;
    seen.current = true;
    capture("topics:facet_update_offer_viewed", {
      targetVersion: FACET_UPDATE_TARGET_VERSION,
      facetCount,
    });
  }, [capture, facetCount]);

  const offerRef = useCallback(
    (button: HTMLButtonElement | null) => {
      if (!button || seen.current || facetCount === 0) return;
      return observeOffer(button, recordView);
    },
    [facetCount, recordView],
  );

  function recordDialogOpen() {
    if (facetCount === 0) return;
    // A click can precede the first observer callback.
    recordView();
    capture("topics:facet_update_dialog_opened", {
      targetVersion: FACET_UPDATE_TARGET_VERSION,
      facetCount,
    });
  }
  return { offerRef, recordDialogOpen };
}

/** Observe the actual button only while this tab is visible. React cleans up the ref on detach. */
function observeOffer(button: HTMLButtonElement, onView: () => void) {
  if (typeof IntersectionObserver === "undefined") return;
  const observer = new IntersectionObserver(
    (entries) => {
      if (document.hidden || !button.isConnected) return;
      if (entries.some((entry) => entry.intersectionRatio > 0)) {
        disconnect();
        onView();
      }
    },
    { threshold: 0.01 },
  );
  function observeWhenVisible() {
    observer.disconnect();
    if (!document.hidden) observer.observe(button);
  }
  function disconnect() {
    observer.disconnect();
    document.removeEventListener("visibilitychange", observeWhenVisible);
  }
  document.addEventListener("visibilitychange", observeWhenVisible);
  observeWhenVisible();
  return disconnect;
}

function offerLabel(
  updates: readonly { name: string; latestVersion: number }[] = [],
): string | null {
  if (updates.length === 0) return null;
  if (updates.length > 1) return `${updates.length} facet updates available`;
  return `${updates[0].name} v${updates[0].latestVersion} available`;
}
