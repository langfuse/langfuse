/**
 * Features a member can ask their organization admins to enable. Adding a
 * feature here makes it requestable via
 * `featureEnablementRequests.requestFromAdmins`.
 */
export const requestableFeatures = {
  halo: {
    name: "Langfuse Halo",
    settingName: "AI features",
    settingsPath: (orgId: string) => `/organization/${orgId}/settings`,
  },
} as const satisfies Record<
  string,
  {
    name: string;
    settingName: string;
    settingsPath: (orgId: string) => string;
  }
>;

export type RequestableFeature = keyof typeof requestableFeatures;

export const requestableFeatureKeys = Object.keys(requestableFeatures) as [
  RequestableFeature,
  ...RequestableFeature[],
];
