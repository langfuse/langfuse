import { useSession } from "next-auth/react";

import { env } from "@/src/env.mjs";
import { useRequestFeatureFromAdmins } from "@/src/features/feature-enablement-requests/components/useRequestFeatureFromAdmins";
import { InAppAgentDisabledDialogView } from "@/src/features/in-app-agent/components/InAppAgentDisabledDialogView";
import { type InAppAgentEntryPoint } from "@/src/features/in-app-agent/components/InAppAiAgentProvider";
import { useCopyAdminRequest } from "@/src/features/in-app-agent/lib/useCopyAdminRequest";
import { usePostHogClientCapture } from "@/src/features/posthog-analytics/usePostHogClientCapture";
import { useHasOrganizationAccess } from "@/src/features/rbac/utils/checkOrganizationAccess";
import { api } from "@/src/utils/api";

function adminRequestMessage(organizationId: string) {
  const settingsUrl = `${window.location.origin}${env.NEXT_PUBLIC_BASE_PATH ?? ""}/organization/${organizationId}/settings`;

  return `Hi! Could you enable AI features for our Langfuse organization? You can turn them on in the organization settings: ${settingsUrl}\n\nThanks!`;
}

/** Dialog content; render it from a `DialogController`. */
export function InAppAgentDisabledDialog({
  organizationId,
  entryPoint,
  isEnabling,
  onEnablingChange,
  onEnabled,
}: {
  organizationId: string | undefined;
  /** The entry point that opened the dialog. */
  entryPoint: InAppAgentEntryPoint;
  isEnabling: boolean;
  onEnablingChange: (isEnabling: boolean) => void;
  onEnabled: () => void;
}) {
  const { update: updateSession } = useSession();
  const capture = usePostHogClientCapture();
  const canEnable = useHasOrganizationAccess({
    organizationId,
    scope: "organization:update",
  });
  const enableAIFeatures = api.organizations.update.useMutation();
  const { copyRequest, isRequestCopied } = useCopyAdminRequest();
  const adminRequest = useRequestFeatureFromAdmins({
    organizationId,
    feature: "halo",
  });

  if (canEnable && organizationId) {
    const enable = async () => {
      onEnablingChange(true);
      try {
        await enableAIFeatures.mutateAsync({
          orgId: organizationId,
          aiFeaturesEnabled: true,
        });
        capture("in_app_agent:ai_features_enabled", { entryPoint });
        // The organization's setting is read from the session.
        await updateSession();
      } finally {
        onEnablingChange(false);
      }
      onEnabled();
    };

    return (
      <InAppAgentDisabledDialogView
        canEnable
        isEnabling={isEnabling}
        onEnable={() => {
          // The mutation reports its own error; the dialog stays for a retry.
          enable().catch(() => undefined);
        }}
      />
    );
  }

  return (
    <InAppAgentDisabledDialogView
      canEnable={false}
      isRequestCopied={isRequestCopied}
      onCopyRequest={() => {
        if (!organizationId) {
          return;
        }

        capture("in_app_agent:ai_features_admin_request", {
          method: "copy",
          entryPoint,
        });
        copyRequest(adminRequestMessage(organizationId));
      }}
      isEmailRequestPending={adminRequest.isPending}
      isEmailRequested={adminRequest.isRequested}
      onEmailAdmins={() => {
        if (!organizationId) {
          return;
        }

        capture("in_app_agent:ai_features_admin_request", {
          method: "email",
          entryPoint,
        });
        adminRequest.request();
      }}
    />
  );
}
