import { useEffect, useState } from "react";

import { useOpenInAgent } from "@/src/features/open-in-agent/hooks/useOpenInAgent";
import { usePostHogClientCapture } from "@/src/features/posthog-analytics/usePostHogClientCapture";
import { FeatureEmptyState } from "./components/FeatureEmptyState/FeatureEmptyState";
import { FEATURE_ENTRIES } from "./constants/featureEntries";
import type { EmptyStateAction } from "./featureStateAnalytics";
import { useEmptyStateVisitStore } from "./store/emptyStateVisitStore";
import type { EmptyFeatureState, FeatureName } from "./types";

type ConnectedFeatureEmptyStateProps = {
  feature: FeatureName;
  projectId: string;
  state: EmptyFeatureState;
  onRetry: () => void;
};

/** A feature's empty state in the app: the remembered Open in tool, links and events. */
export function ConnectedFeatureEmptyState({
  feature,
  projectId,
  state,
  onRetry,
}: ConnectedFeatureEmptyStateProps) {
  const entry = FEATURE_ENTRIES[feature];
  const capture = usePostHogClientCapture();
  const { rememberedTool, openInTool } = useOpenInAgent(
    projectId,
    entry.prompt.id,
  );
  const [isOpenedInTool, setIsOpenedInTool] = useState(false);
  const markViewed = useEmptyStateVisitStore(
    (store) => store.actions.markViewed,
  );

  // The sign-in session's "no traces" paints at once, but it's a view only once the tracing check confirms it.
  const isConfirmed = state.name !== "requiresFeature" || !state.isFromSession;

  // Once per project, feature and state per visit; a re-check that keeps the state sends nothing.
  useEffect(() => {
    if (state.name === "error" || !isConfirmed) return;
    const key = `${projectId}:${feature}:${state.name}`;
    // Read the store, not a render's copy: strict mode runs this twice on mount.
    if (useEmptyStateVisitStore.getState().viewed[key]) return;
    markViewed(key);
    capture("onboarding:empty_state_viewed", {
      projectId,
      featureName: feature,
      stateName: state.name,
    });
  }, [projectId, feature, state.name, isConfirmed, markViewed, capture]);

  const report = (action: EmptyStateAction) => {
    if (state.name === "error") return;
    capture("onboarding:empty_state_action_clicked", {
      projectId,
      featureName: feature,
      stateName: state.name,
      ...action,
    });
  };

  return (
    <FeatureEmptyState
      entry={entry}
      state={state}
      tracingHref={`/project/${projectId}/traces`}
      rememberedTool={rememberedTool}
      isOpenInHintShown={isOpenedInTool}
      actions={{
        onRetry,
        onOpenIn: (tool, href) => {
          report({
            actionName: "openInTool",
            toolName: tool,
            promptId: entry.prompt.id,
          });
          setIsOpenedInTool(true);
          openInTool(tool, href);
        },
        onAfterCopyPrompt: () =>
          report({ actionName: "copyPrompt", promptId: entry.prompt.id }),
        onAfterSetUpTracingClick: () => report({ actionName: "setUpTracing" }),
        onAfterFollowGuideClick: () => report({ actionName: "followGuide" }),
        onAfterOpenDemoClick: () => report({ actionName: "openDemo" }),
      }}
    />
  );
}
