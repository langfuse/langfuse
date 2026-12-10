export const FEATURE_REQUESTED_BUTTON_LABEL = "Admins notified";

type RequestableFeatureConfig = {
  name: string;
  actionVerb: "enable" | "set up";
  settingName?: string;
  setupInstructions?: string;
  actionLabel: string;
  requestButtonLabel: string;
  settingsPath: (orgId: string) => string;
};

/**
 * Features a member can ask their organization admins to enable or set up.
 * Adding a feature here makes it requestable via
 * `featureEnablementRequests.requestFromAdmins`.
 */
export const requestableFeatures = {
  halo: {
    name: "Langfuse Halo",
    actionVerb: "enable",
    settingName: "AI features",
    actionLabel: "Open organization settings",
    requestButtonLabel: "Ask admins to enable",
    settingsPath: (orgId: string) =>
      `/organization/${encodeURIComponent(orgId)}/settings`,
  },
  aiGateway: {
    name: "AI Gateway",
    actionVerb: "set up",
    setupInstructions: "configure ingestion and connect a provider in Langfuse",
    actionLabel: "Set up AI Gateway",
    requestButtonLabel: "Ask admins to set up",
    settingsPath: (orgId: string) =>
      `/organization/${encodeURIComponent(orgId)}/ai-gateway`,
  },
} as const satisfies Record<string, RequestableFeatureConfig>;

export type RequestableFeature = keyof typeof requestableFeatures;

export const requestableFeatureKeys = Object.keys(requestableFeatures) as [
  RequestableFeature,
  ...RequestableFeature[],
];
