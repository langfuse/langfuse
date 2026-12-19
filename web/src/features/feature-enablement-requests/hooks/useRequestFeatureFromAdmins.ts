import { api } from "@/src/utils/api";
import { showSuccessToast } from "@/src/features/notifications/showSuccessToast";
import { showErrorToast } from "@/src/features/notifications/showErrorToast";
import {
  type RequestableFeature,
  requestableFeatures,
} from "@/src/features/feature-enablement-requests/features";
import {
  requestedFeaturesStore,
  useIsFeatureRequested,
} from "@/src/features/feature-enablement-requests/stores/requestedFeaturesStore";

const REQUESTED_BUTTON_LABEL = "Admins notified";

const statusMessages = {
  sent: {
    title: "Request sent",
    description: "Your organization admins were notified by email.",
  },
  already_requested: {
    title: "Already requested",
    description:
      "Your organization admins were already notified today. Try again tomorrow.",
  },
} as const;

const showRequestWarning = (description: string) =>
  showErrorToast(
    "Could not notify admins",
    description,
    {
      errorOrigin: "backend",
      errorCategory: "product_state",
      operation: "featureEnablementRequests.requestFromAdmins",
    },
    "WARNING",
  );

export type FeatureEnablementRequestState = {
  isRequested: boolean;
  isPending: boolean;
  label: string;
  request: () => void;
};

/** Lets a member email their organization admins to enable or set up a feature. */
export function useRequestFeatureFromAdmins({
  organizationId,
  feature,
}: {
  organizationId: string | undefined;
  feature: RequestableFeature;
}): FeatureEnablementRequestState {
  const isRequested = useIsFeatureRequested(feature, organizationId);
  const mutation = api.featureEnablementRequests.requestFromAdmins.useMutation({
    onSuccess: ({ status }, { orgId, feature: requestedFeature }) => {
      switch (status) {
        case "sent":
        case "already_requested":
          requestedFeaturesStore
            .getState()
            .markRequested(requestedFeature, orgId);
          // oxlint-disable-next-line typescript/no-deprecated -- Admin enablement request email sent off-screen.
          showSuccessToast({
            ...statusMessages[status],
            operation: "featureEnablementRequests.requestFromAdmins",
          });
          return;
        case "no_admins":
          showRequestWarning(
            "This organization has no other admins to notify.",
          );
          return;
        case "email_unavailable":
          showRequestWarning(
            "The email could not be sent from this Langfuse instance.",
          );
          return;
        default: {
          const unhandled: never = status;
          throw new Error(`Unhandled request status: ${String(unhandled)}`);
        }
      }
    },
  });

  const label = isRequested
    ? REQUESTED_BUTTON_LABEL
    : requestableFeatures[feature].requestButtonLabel;

  return {
    isRequested,
    isPending: mutation.isPending,
    label,
    request: () => {
      if (!organizationId || isRequested || mutation.isPending) return;
      mutation.mutate({ orgId: organizationId, feature });
    },
  };
}
