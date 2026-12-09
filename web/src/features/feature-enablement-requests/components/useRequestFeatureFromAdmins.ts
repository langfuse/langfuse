import { useState } from "react";

import { api } from "@/src/utils/api";
import { showSuccessToast } from "@/src/features/notifications/showSuccessToast";
import { showErrorToast } from "@/src/features/notifications/showErrorToast";
import { type RequestableFeature } from "@/src/features/feature-enablement-requests/features";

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

/** Lets a member email their organization admins to enable a feature. */
export function useRequestFeatureFromAdmins({
  organizationId,
  feature,
}: {
  organizationId: string | undefined;
  feature: RequestableFeature;
}) {
  const [isRequested, setIsRequested] = useState(false);
  const mutation = api.featureEnablementRequests.requestFromAdmins.useMutation({
    onSuccess: ({ status }) => {
      if (status === "sent" || status === "already_requested") {
        setIsRequested(true);
        showSuccessToast({
          ...statusMessages[status],
          operation: "featureEnablementRequests.requestFromAdmins",
        });
        return;
      }
      showErrorToast(
        "Could not notify admins",
        status === "no_admins"
          ? "This organization has no other admins to notify."
          : "The email could not be sent from this Langfuse instance.",
        {
          errorOrigin: "backend",
          errorCategory: "product_state",
          operation: "featureEnablementRequests.requestFromAdmins",
        },
        "WARNING",
      );
    },
  });

  return {
    isRequested,
    isPending: mutation.isPending,
    request: () => {
      if (!organizationId) return;
      mutation.mutate({ orgId: organizationId, feature });
    },
  };
}
