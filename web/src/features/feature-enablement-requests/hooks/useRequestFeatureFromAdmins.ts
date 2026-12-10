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
      switch (status) {
        case "sent":
        case "already_requested":
          setIsRequested(true);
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

  return {
    isRequested,
    isPending: mutation.isPending,
    request: () => {
      if (!organizationId) return;
      mutation.mutate({ orgId: organizationId, feature });
    },
  };
}
