import { useSession } from "next-auth/react";
import { useRouter } from "next/router";

import type { InAppAgentAvailabilityDecision } from "@langfuse/shared/in-app-agent";
import { env } from "@/src/env.mjs";
import { useRequestFeatureFromAdmins } from "@/src/features/feature-enablement-requests/hooks/useRequestFeatureFromAdmins";
import { InAppAgentDisabledDialogView } from "@/src/features/in-app-agent/components/InAppAgentDisabledDialogView";
import { type InAppAgentEntryPoint } from "@/src/features/in-app-agent/components/InAppAiAgentProvider";
import { useCopyAdminRequest } from "@/src/features/in-app-agent/lib/useCopyAdminRequest";
import { usePostHogClientCapture } from "@/src/features/posthog-analytics/usePostHogClientCapture";
import { useHasOrganizationAccess } from "@/src/features/rbac/utils/checkOrganizationAccess";
import { useHasProjectAccess } from "@/src/features/rbac/utils/checkProjectAccess";
import { api } from "@/src/utils/api";

function adminRequestMessage(params: {
  organizationId: string;
  projectId?: string;
  availability?: InAppAgentAvailabilityDecision | null;
}) {
  const base = `${window.location.origin}${env.NEXT_PUBLIC_BASE_PATH ?? ""}`;
  const orgSettingsUrl = `${base}/organization/${params.organizationId}/settings`;
  const orgLlmUrl = `${base}/organization/${params.organizationId}/settings/llm-connections`;
  const projectLlmUrl = params.projectId
    ? `${base}/project/${params.projectId}/settings/llm-connections`
    : orgLlmUrl;

  if (
    params.availability &&
    !params.availability.available &&
    (params.availability.reason === "project_config_blocked" ||
      params.availability.reason === "organization_config_blocked")
  ) {
    const targetUrl =
      params.availability.blockedScope === "project"
        ? projectLlmUrl
        : orgLlmUrl;
    return `Hi! Our Halo LLM connection is currently unavailable (${params.availability.blockMessage ?? "connection deleted or inaccessible"}). Could you update or clear it in settings: ${targetUrl}\n\nThanks!`;
  }

  if (
    params.availability &&
    !params.availability.available &&
    !params.availability.instanceModelConfigured
  ) {
    return `Hi! Could you configure a Halo LLM connection for our Langfuse organization so we can use Halo? You can set it up here: ${orgLlmUrl}\n\nThanks!`;
  }

  return `Hi! Could you enable Langfuse Halo for our organization? You can turn on AI features in organization settings (${orgSettingsUrl}) or select a Halo LLM connection (${orgLlmUrl}).\n\nThanks!`;
}

/** Dialog content; render it from a `DialogController`. */
export function InAppAgentDisabledDialog({
  organizationId,
  projectId,
  availability,
  entryPoint,
  isEnabling,
  onEnablingChange,
  onEnabled,
  onNavigate,
}: {
  organizationId: string | undefined;
  projectId?: string;
  availability?: InAppAgentAvailabilityDecision | null;
  /** The entry point that opened the dialog. */
  entryPoint: InAppAgentEntryPoint;
  isEnabling: boolean;
  onEnablingChange: (isEnabling: boolean) => void;
  onEnabled: () => void;
  onNavigate?: () => void;
}) {
  const { update: updateSession } = useSession();
  const router = useRouter();
  const utils = api.useUtils();
  const capture = usePostHogClientCapture();
  const canEnable = useHasOrganizationAccess({
    organizationId,
    scope: "organization:update",
  });
  const canConfigureProject = useHasProjectAccess({
    projectId,
    scope: "llmApiKeys:create",
  });
  const enableAIFeatures = api.organizations.update.useMutation();
  const { copyRequest, isRequestCopied } = useCopyAdminRequest();
  const adminRequest = useRequestFeatureFromAdmins({
    organizationId,
    feature: "halo",
  });

  const navigateToSettings = (target: "organization" | "project") => {
    let href: string | undefined;
    if (target === "project" && projectId) {
      href = `/project/${projectId}/settings/llm-connections`;
    } else if (organizationId) {
      href = `/organization/${organizationId}/settings/llm-connections`;
    }
    if (!href) {
      return;
    }
    onNavigate?.();
    router.push(href).catch(() => undefined);
  };

  const handleCopyRequest = () => {
    if (!organizationId) {
      return;
    }

    capture("in_app_agent:ai_features_admin_request", {
      method: "copy",
      entryPoint,
    });
    copyRequest(
      adminRequestMessage({ organizationId, projectId, availability }),
    );
  };

  const handleEmailAdmins = () => {
    if (!organizationId) {
      return;
    }

    capture("in_app_agent:ai_features_admin_request", {
      method: "email",
      entryPoint,
    });
    adminRequest.request();
  };

  if (
    availability &&
    !availability.available &&
    (availability.reason === "project_config_blocked" ||
      availability.reason === "organization_config_blocked")
  ) {
    const blockedScope = availability.blockedScope ?? "organization";
    const canManageBinding =
      blockedScope === "project" ? canConfigureProject : canEnable;

    return (
      <InAppAgentDisabledDialogView
        mode="blocked"
        blockedScope={blockedScope}
        blockMessage={
          availability.blockMessage ??
          "The configured LLM connection for Halo is unavailable."
        }
        canManageBinding={canManageBinding}
        onConfigureModel={
          canManageBinding
            ? () => {
                navigateToSettings(blockedScope);
              }
            : undefined
        }
        isRequestCopied={isRequestCopied}
        onCopyRequest={handleCopyRequest}
        isEmailRequestPending={adminRequest.isPending}
        isEmailRequested={adminRequest.isRequested}
        onEmailAdmins={handleEmailAdmins}
      />
    );
  }

  if (
    availability &&
    !availability.available &&
    (availability.reason === "instance_model_unconfigured" ||
      !availability.instanceModelConfigured)
  ) {
    const canConfigureAny = canEnable || canConfigureProject;
    return (
      <InAppAgentDisabledDialogView
        mode="unconfigured"
        canConfigureModel={canConfigureAny}
        onConfigureModel={
          canConfigureAny
            ? () => {
                navigateToSettings(canEnable ? "organization" : "project");
              }
            : undefined
        }
        isRequestCopied={isRequestCopied}
        onCopyRequest={handleCopyRequest}
        isEmailRequestPending={adminRequest.isPending}
        isEmailRequested={adminRequest.isRequested}
        onEmailAdmins={handleEmailAdmins}
      />
    );
  }

  if (canEnable && organizationId) {
    const enable = async () => {
      onEnablingChange(true);
      try {
        await enableAIFeatures.mutateAsync({
          orgId: organizationId,
          aiFeaturesEnabled: true,
        });
        capture("in_app_agent:ai_features_enabled", { entryPoint });
        // The organization's setting is read from the session and availability query.
        await updateSession();
        if (projectId) {
          await utils.inAppAgent.availability.invalidate({ projectId });
        }
      } finally {
        onEnablingChange(false);
      }
      onEnabled();
    };

    return (
      <InAppAgentDisabledDialogView
        mode="ai_features_disabled"
        canEnable
        isEnabling={isEnabling}
        onEnable={() => {
          // The mutation reports its own error; the dialog stays for a retry.
          enable().catch(() => undefined);
        }}
        onConfigureModel={() => {
          navigateToSettings("organization");
        }}
      />
    );
  }

  return (
    <InAppAgentDisabledDialogView
      mode="ai_features_disabled"
      canEnable={false}
      canConfigureModel={canConfigureProject}
      onConfigureModel={
        canConfigureProject
          ? () => {
              navigateToSettings("project");
            }
          : undefined
      }
      isRequestCopied={isRequestCopied}
      onCopyRequest={handleCopyRequest}
      isEmailRequestPending={adminRequest.isPending}
      isEmailRequested={adminRequest.isRequested}
      onEmailAdmins={handleEmailAdmins}
    />
  );
}
