/* eslint-disable no-nested-ternary */
import { useEffect, useRef, useState } from "react";
import { useSession } from "next-auth/react";
import { usePostHogClientCapture } from "@/src/features/posthog-analytics/usePostHogClientCapture";
import { useReadPath } from "@/src/features/events/hooks/useReadPath";
import { V4_PREVIEW_LABEL } from "@/src/features/events/lib/v4PreviewLabel";
import { isInternalViewEnabled } from "@/src/features/feature-flags/utils";
import { useInternalFeaturesEnabled } from "@/src/features/feature-flags/hooks/useInternalFeaturesEnabled";
import { belongsToSessionEvalsProject } from "@/src/features/evals/sessionEvalsAccess";
import { formatActionError } from "@/src/features/rbac/fns/formatActionError";
import { api, reportTrpcError } from "@/src/utils/api";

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
  const [pendingToggles, setPendingToggles] = useState<
    Partial<
      Record<
        PreviewFlag,
        { enabled: boolean; inFlight: boolean; revertTo?: boolean }
      >
    >
  >({});
  const modalSessionRef = useRef(0);
  const pendingSessionByFlagRef = useRef<Partial<Record<PreviewFlag, number>>>(
    {},
  );

  const clearPendingToggle = (flag: PreviewFlag) => {
    setPendingToggles((current) => {
      if (!(flag in current)) return current;
      const next = { ...current };
      delete next[flag];
      return next;
    });
  };

  useEffect(() => {
    return () => {
      modalSessionRef.current += 1;
    };
  }, []);

  const setFeaturePreviewEnabled =
    api.userAccount.setFeaturePreviewEnabled.useMutation({
      onSuccess: async (_data, variables) => {
        if (
          pendingSessionByFlagRef.current[variables.flag] ===
          modalSessionRef.current
        ) {
          setToggleError((current) =>
            current?.flag === variables.flag ? null : current,
          );
        }

        capture("user_settings:feature_preview_toggled", {
          feature: variables.flag,
          isEnabled: variables.enabled,
        });

        let refreshedSession: Awaited<ReturnType<typeof authSession.update>> =
          null;
        try {
          refreshedSession = await authSession.update();
        } catch {
          refreshedSession = null;
        }

        if (
          refreshedSession?.user?.featureFlags[variables.flag] ===
          variables.enabled
        ) {
          clearPendingToggle(variables.flag);
          return;
        }

        setPendingToggles((current) => ({
          ...current,
          [variables.flag]: {
            enabled: variables.enabled,
            inFlight: false,
          },
        }));
        if (
          pendingSessionByFlagRef.current[variables.flag] ===
          modalSessionRef.current
        ) {
          setToggleError({
            flag: variables.flag,
            message:
              "Saved, but couldn't refresh your session. Reload the page to apply.",
          });
        }
      },
      onError: (error, variables) => {
        setPendingToggles((current) => {
          const entry = current[variables.flag];
          if (!entry) return current;
          const next = { ...current };
          if (entry.revertTo !== undefined) {
            next[variables.flag] = {
              enabled: entry.revertTo,
              inFlight: false,
            };
          } else {
            delete next[variables.flag];
          }
          return next;
        });
        const isInlineVisible =
          pendingSessionByFlagRef.current[variables.flag] ===
          modalSessionRef.current;
        reportTrpcError(error, "feature_previews", {
          showToast: !isInlineVisible,
        });
        if (isInlineVisible) {
          setToggleError({
            flag: variables.flag,
            message: formatActionError(
              error,
              "Couldn't update feature preview. Try again.",
            ),
          });
        }
      },
    });

  const onToggle = (flag: PreviewFlag) => (enabled: boolean) => {
    setToggleError((current) => (current?.flag === flag ? null : current));
    setPendingToggles((current) => ({
      ...current,
      [flag]: {
        enabled,
        inFlight: true,
        revertTo: current[flag]?.inFlight
          ? current[flag]?.revertTo
          : current[flag]?.enabled,
      },
    }));
    pendingSessionByFlagRef.current[flag] = modalSessionRef.current;
    setFeaturePreviewEnabled.mutate({ flag, enabled });
  };

  const errorFor = (flag: PreviewFlag) =>
    toggleError?.flag === flag ? toggleError.message : undefined;

  const isAnyToggling =
    setFeaturePreviewEnabled.isPending ||
    Object.values(pendingToggles).some((entry) => entry?.inFlight);

  const isFlagToggling = (flag: PreviewFlag) =>
    (setFeaturePreviewEnabled.isPending &&
      setFeaturePreviewEnabled.variables?.flag === flag) ||
    Boolean(pendingToggles[flag]?.inFlight);

  const flagEnabled = (flag: PreviewFlag, sessionEnabled: boolean) =>
    pendingToggles[flag]?.enabled ?? sessionEnabled;

  const isModernSessionEnabled =
    isV4 &&
    (flagEnabled(
      "sessionViewV2",
      authSession.data?.user?.featureFlags.sessionViewV2 === true,
    ) ||
      authSession.data?.environment.enableExperimentalFeatures === true);

  const sessionEvalsWarningReason = internalViewEnabled
    ? "Session evals are enabled by Internal view. Switching to External view hides them unless they have been enabled for you separately."
    : undefined;

  const state: Partial<Record<PreviewFlag, PreviewState>> = {
    reports: isInternalViewEnabled(authSession.data)
      ? {
          enabled: flagEnabled(
            "reports",
            authSession.data?.user?.featureFlags.reports === true,
          ),
          error: errorFor("reports"),
          onToggle: onToggle("reports"),
          isToggling: isFlagToggling("reports"),
        }
      : undefined,
    haloAutomations: isInternalViewEnabled(authSession.data)
      ? {
          enabled:
            authSession.data?.user?.featureFlags.haloAutomations === true,
          onToggle: onToggle("haloAutomations"),
          isToggling:
            setFeaturePreviewEnabled.isPending &&
            setFeaturePreviewEnabled.variables?.flag === "haloAutomations",
        }
      : undefined,
    sessionTranscriptEvals: belongsToSessionEvalsProject(authSession.data?.user)
      ? {
          enabled:
            internalViewEnabled ||
            flagEnabled(
              "sessionTranscriptEvals",
              authSession.data?.user?.featureFlags.sessionTranscriptEvals ===
                true,
            ),
          disabled: internalViewEnabled,
          warningReason: sessionEvalsWarningReason,
          error: errorFor("sessionTranscriptEvals"),
          onToggle: onToggle("sessionTranscriptEvals"),
          isToggling: isAnyToggling,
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
      isToggling: isAnyToggling,
    },
    sessionViewV2Timeline: {
      enabled:
        isModernSessionEnabled &&
        (flagEnabled(
          "sessionViewV2Timeline",
          authSession.data?.user?.featureFlags.sessionViewV2Timeline === true,
        ) ||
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
      isToggling: isAnyToggling,
    },
  };

  return (
    <FeaturePreviewModal
      open={open}
      onOpenChange={(nextOpen) => {
        if (!nextOpen) {
          modalSessionRef.current += 1;
          setToggleError(null);
        }
        onOpenChange(nextOpen);
      }}
      state={state}
    />
  );
}
