/* eslint-disable no-nested-ternary */
import { useState } from "react";
import { useSession } from "next-auth/react";
import { usePostHogClientCapture } from "@/src/features/posthog-analytics/usePostHogClientCapture";
import { useReadPath } from "@/src/features/events/hooks/useReadPath";
import { V4_PREVIEW_LABEL } from "@/src/features/events/lib/v4PreviewLabel";
import { isInternalViewEnabled } from "@/src/features/feature-flags/utils";
import { useInternalFeaturesEnabled } from "@/src/features/feature-flags/hooks/useInternalFeaturesEnabled";
import { belongsToSessionEvalsProject } from "@/src/features/evals/sessionEvalsAccess";
import { formatActionError } from "@/src/features/rbac/fns/formatActionError";
import { api, reportTrpcErrorWithoutToast } from "@/src/utils/api";

import {
  FeaturePreviewModal,
  type PreviewFlag,
  type PreviewState,
} from "./FeaturePreviewModal";

type ControlledFeaturePreviewModalProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
};

export function ControlledFeaturePreviewModal({
  open,
  onOpenChange,
}: ControlledFeaturePreviewModalProps) {
  const authSession = useSession();
  const { isV4 } = useReadPath();
  const internalViewEnabled = useInternalFeaturesEnabled();
  const capture = usePostHogClientCapture();
  const [toggleError, setToggleError] = useState<{
    flag: PreviewFlag;
    message: string;
  } | null>(null);
  const setFeaturePreviewEnabled =
    api.userAccount.setFeaturePreviewEnabled.useMutation({
      onSuccess: async (_data, variables) => {
        setToggleError(null);
        await authSession.update();

        capture("user_settings:feature_preview_toggled", {
          feature: variables.flag,
          isEnabled: variables.enabled,
        });
      },
      onError: (error, variables) => {
        reportTrpcErrorWithoutToast(error, "feature_previews");
        setToggleError({
          flag: variables.flag,
          message: formatActionError(
            error,
            "Couldn't update feature preview. Try again.",
          ),
        });
      },
    });

  const onToggle = (flag: PreviewFlag) => (enabled: boolean) => {
    setToggleError(null);
    setFeaturePreviewEnabled.mutate({ flag, enabled });
  };

  const errorFor = (flag: PreviewFlag) =>
    toggleError?.flag === flag ? toggleError.message : undefined;

  const isModernSessionEnabled =
    isV4 &&
    (authSession.data?.user?.featureFlags.sessionViewV2 === true ||
      authSession.data?.environment.enableExperimentalFeatures === true);

  const sessionEvalsWarningReason = internalViewEnabled
    ? "Session evals are enabled by Internal view. Switching to External view hides them unless they have been enabled for you separately."
    : undefined;

  const state: Partial<Record<PreviewFlag, PreviewState>> = {
    reports: isInternalViewEnabled(authSession.data)
      ? {
          enabled: authSession.data?.user?.featureFlags.reports === true,
          error: errorFor("reports"),
          onToggle: onToggle("reports"),
          isToggling:
            setFeaturePreviewEnabled.isPending &&
            setFeaturePreviewEnabled.variables?.flag === "reports",
        }
      : undefined,
    sessionTranscriptEvals: belongsToSessionEvalsProject(authSession.data?.user)
      ? {
          enabled:
            internalViewEnabled ||
            authSession.data?.user?.featureFlags.sessionTranscriptEvals ===
              true,
          disabled: internalViewEnabled,
          warningReason: sessionEvalsWarningReason,
          error: errorFor("sessionTranscriptEvals"),
          onToggle: onToggle("sessionTranscriptEvals"),
          isToggling: setFeaturePreviewEnabled.isPending,
        }
      : undefined,
    sessionViewV2: {
      enabled: isModernSessionEnabled,
      disabled:
        !isV4 ||
        authSession.data?.environment.enableExperimentalFeatures === true,
      warningReason: !isV4
        ? `Redesigned Session View is only available on the events-backed session view. Turn on ${V4_PREVIEW_LABEL} to enable it.`
        : authSession.data?.environment.enableExperimentalFeatures === true
          ? "This preview is enabled by LANGFUSE_ENABLE_EXPERIMENTAL_FEATURES, so a per-user opt-out does not disable it."
          : undefined,
      error: errorFor("sessionViewV2"),
      onToggle: onToggle("sessionViewV2"),
      isToggling: setFeaturePreviewEnabled.isPending,
    },
    sessionViewV2Timeline: {
      enabled:
        isModernSessionEnabled &&
        (authSession.data?.user?.featureFlags.sessionViewV2Timeline === true ||
          authSession.data?.environment.enableExperimentalFeatures === true),
      disabled:
        !isModernSessionEnabled ||
        authSession.data?.environment.enableExperimentalFeatures === true,
      warningReason: !isV4
        ? `Redesigned Session View is only available on the events-backed session view. Turn on ${V4_PREVIEW_LABEL} to enable it.`
        : !isModernSessionEnabled
          ? "Enable Redesigned Session View before enabling the Session Timeline."
          : authSession.data?.environment.enableExperimentalFeatures === true
            ? "This preview is enabled by LANGFUSE_ENABLE_EXPERIMENTAL_FEATURES, so a per-user opt-out does not disable it."
            : undefined,
      error: errorFor("sessionViewV2Timeline"),
      onToggle: onToggle("sessionViewV2Timeline"),
      isToggling: setFeaturePreviewEnabled.isPending,
    },
  };

  return (
    <FeaturePreviewModal
      open={open}
      onOpenChange={(nextOpen) => {
        if (!nextOpen) {
          setToggleError(null);
        }
        onOpenChange(nextOpen);
      }}
      state={state}
    />
  );
}
