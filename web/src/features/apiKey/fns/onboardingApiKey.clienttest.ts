import { describe, expect, it } from "vitest";

import { onboardingApiKeyCreateInput } from "./onboardingApiKey";

describe("onboardingApiKeyCreateInput", () => {
  it("creates a named Developer key without expiry", () => {
    expect(onboardingApiKeyCreateInput("project-1")).toStrictEqual({
      projectId: "project-1",
      name: "onboarding-setup-key",
      role: "MEMBER",
    });
  });
});
