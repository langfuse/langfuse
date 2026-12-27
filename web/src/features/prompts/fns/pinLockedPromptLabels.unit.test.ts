import { describe, expect, it } from "vitest";

import { pinLockedPromptLabels } from "./pinLockedPromptLabels";

describe("pinLockedPromptLabels", () => {
  it("pins locked protected labels to currentLabels when user lacks protected label access", () => {
    expect(
      pinLockedPromptLabels({
        currentLabels: ["production", "staging"],
        selectedLabels: ["staging", "canary", "release"],
        protectedLabels: new Set(["production", "release"]),
        hasProtectedLabelAccess: false,
      }),
    ).toEqual(["staging", "canary", "production"]);
  });

  it("allows adding and removing protected labels when user has protected label access", () => {
    expect(
      pinLockedPromptLabels({
        currentLabels: ["production", "staging"],
        selectedLabels: ["staging", "release"],
        protectedLabels: new Set(["production", "release"]),
        hasProtectedLabelAccess: true,
      }),
    ).toEqual(["staging", "release"]);
  });
});
