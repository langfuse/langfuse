// @vitest-environment node

import { expect, it } from "vitest";
import { testFeatureFlags } from "@/src/__tests__/fixtures/feature-flags";
import { canOpenPersonalFeaturePreviews } from "./canOpenPersonalFeaturePreviews";

it("opens personal previews for signed-in customers without internal or V4 access", () => {
  const session = {
    expires: "2099-01-01",
    environment: {
      enableExperimentalFeatures: false,
      selfHostedInstancePlan: null,
    },
    user: {
      id: "user-1",
      email: "member@example.com",
      v4BetaEnabled: false,
      canCreateOrganizations: true,
      organizations: [],
      featureFlags: testFeatureFlags({ internalFeatures: false }),
    },
    policies: [],
  };
  expect(
    canOpenPersonalFeaturePreviews({ session, isLangfuseCloud: false }),
  ).toBe(true);
  expect(
    canOpenPersonalFeaturePreviews({ session, isLangfuseCloud: true }),
  ).toBe(true);
});
