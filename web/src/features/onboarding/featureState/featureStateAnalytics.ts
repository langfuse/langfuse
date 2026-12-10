import type { AgentTool } from "@/src/features/open-in-agent/types";
import type { EmptyFeatureState, FeatureName } from "./types";

// The feature empty states' funnel. Metadata only: never the prompt's text or a link.

/** The empty states a person can act on: "loading" and "error" are not empty states. */
type EmptyStateName = Extract<
  EmptyFeatureState["name"],
  "requiresFeature" | "missingData"
>;

type EmptyStateContext = {
  projectId: string;
  featureName: FeatureName;
  stateName: EmptyStateName;
};

/** What was done on the empty state; Open in also names the tool. */
export type EmptyStateAction =
  | { actionName: "setUpTracing" | "followGuide" | "openDemo" }
  | { actionName: "copyPrompt"; promptId: string }
  | { actionName: "openInTool"; toolName: AgentTool; promptId: string };

export type FeatureStateEventMap = {
  "onboarding:empty_state_viewed": EmptyStateContext;
  "onboarding:empty_state_action_clicked": EmptyStateContext & EmptyStateAction;
};
