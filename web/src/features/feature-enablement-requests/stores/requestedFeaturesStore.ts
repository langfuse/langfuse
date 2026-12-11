import { useStore } from "zustand";
import { createStore } from "zustand/vanilla";

import type { RequestableFeature } from "@/src/features/feature-enablement-requests/features";

type RequestedFeatureKey = `${RequestableFeature}:${string}`;

type RequestedFeaturesState = {
  requestedKeys: Record<RequestedFeatureKey, true>;
  markRequested: (feature: RequestableFeature, orgId: string) => void;
};

function requestedFeatureKey(
  feature: RequestableFeature,
  orgId: string,
): RequestedFeatureKey {
  return `${feature}:${orgId}`;
}

/** Shared across surfaces so requesting setup in one updates sibling surfaces immediately. */
export const requestedFeaturesStore = createStore<RequestedFeaturesState>()(
  (set) => ({
    requestedKeys: {},
    markRequested: (feature, orgId) =>
      set((state) => {
        const key = requestedFeatureKey(feature, orgId);
        if (state.requestedKeys[key]) return state;
        return {
          requestedKeys: { ...state.requestedKeys, [key]: true },
        };
      }),
  }),
);

export function useIsFeatureRequested(
  feature: RequestableFeature,
  organizationId: string | undefined,
): boolean {
  return useStore(requestedFeaturesStore, (state) =>
    organizationId !== undefined
      ? Boolean(
          state.requestedKeys[requestedFeatureKey(feature, organizationId)],
        )
      : false,
  );
}
