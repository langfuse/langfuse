import { useSession } from "next-auth/react";

import { env } from "@/src/env.mjs";
import { useRequestFeatureFromAdmins } from "@/src/features/feature-enablement-requests/hooks/useRequestFeatureFromAdmins";
import { EnableAiFeaturesDialogView } from "@/src/features/ai-features/components/EnableAiFeaturesDialogView";
import { type InAppAgentEntryPoint } from "@/src/features/in-app-agent/components/InAppAiAgentProvider";
import { useCopyAdminRequest } from "@/src/features/in-app-agent/lib/useCopyAdminRequest";
import { useLangfuseCloudRegion } from "@/src/features/organizations/hooks";
import { AI_FEATURES_CLOUD_DATA_USE } from "@/src/features/organizations/hooks/useAIFeaturesDataUseText";
import { usePostHogClientCapture } from "@/src/features/posthog-analytics/usePostHogClientCapture";
import { useHasOrganizationAccess } from "@/src/features/rbac/utils/checkOrganizationAccess";
import { api } from "@/src/utils/api";

function adminRequestMessage(organizationId: string, isLangfuseCloud: boolean) {
  const settingsUrl = `${window.location.origin}${env.NEXT_PUBLIC_BASE_PATH ?? ""}/organization/${organizationId}/settings`;
  const dataUse = isLangfuseCloud ? `\n\n${AI_FEATURES_CLOUD_DATA_USE}` : "";

  return `Hi! Could you enable AI features for our Langfuse organization? You can turn them on in the organization settings: ${settingsUrl}${dataUse}\n\nThanks!`;
}

/** Where the dialog was opened from: a Halo entry point or another AI feature. */
export type AiFeaturesEntryPoint =
  | InAppAgentEntryPoint
  | "ai_filters"
  | "ai_suggestion"
  | "search_ask_ai";

/** Dialog content; render it from a `DialogController`. */
export function EnableAiFeaturesDialog({
  organizationId,
  entryPoint,
  requirement,
  isEnabling,
  onEnablingChange,
  onEnabled,
}: {
  organizationId: string | undefined;
  /** The entry point that opened the dialog. */
  entryPoint: AiFeaturesEntryPoint;
  requirement: string;
  isEnabling: boolean;
  onEnablingChange: (isEnabling: boolean) => void;
  onEnabled: () => void;
}) {
  const { update: updateSession } = useSession();
  const { isLangfuseCloud } = useLangfuseCloudRegion();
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
      <EnableAiFeaturesDialogView
        requirement={requirement}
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
    <EnableAiFeaturesDialogView
      requirement={requirement}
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
        copyRequest(adminRequestMessage(organizationId, isLangfuseCloud));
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
