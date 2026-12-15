// @vitest-environment node

import { expect, it } from "vitest";
import { testFeatureFlags } from "@/src/__tests__/fixtures/feature-flags";
import { createSession } from "@/src/__tests__/fixtures/session-factory";
import { canOpenPersonalFeaturePreviews } from "./canOpenPersonalFeaturePreviews";

it("hides personal previews even on Cloud when all previews are retired", () => {
  const session = createSession({
    expires: "2099-01-01",
    user: {
      email: "member@example.com",
      v4BetaEnabled: false,
      featureFlags: testFeatureFlags({ internalFeatures: false }),
    },
  });
  expect(
    canOpenPersonalFeaturePreviews({ session, isLangfuseCloud: false }),
  ).toBe(false);
  expect(
    canOpenPersonalFeaturePreviews({ session, isLangfuseCloud: true }),
  ).toBe(false);
});
