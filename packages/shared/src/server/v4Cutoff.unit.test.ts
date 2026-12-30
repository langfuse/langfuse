import { describe, expect, it } from "vitest";

import {
  isV4CutoffActive,
  tracingOnboardingReadsLegacyTraces,
} from "./v4Cutoff";

const active = {
  cloudRegion: "EU",
  enabled: "true",
  exemptProjectIds: ["project-exempt"],
  projectId: "project-1",
};

describe("isV4CutoffActive", () => {
  it("cuts only a non-exempt Cloud project while the switch is on", () => {
    expect(isV4CutoffActive(active)).toBe(true);
    expect(isV4CutoffActive({ ...active, enabled: "false" })).toBe(false);
    expect(isV4CutoffActive({ ...active, enabled: undefined })).toBe(false);
    expect(isV4CutoffActive({ ...active, cloudRegion: undefined })).toBe(false);
    expect(isV4CutoffActive({ ...active, projectId: "project-exempt" })).toBe(
      false,
    );
  });
});

describe("tracingOnboardingReadsLegacyTraces", () => {
  it("reads legacy traces only for exempt, self-hosted and legacy-mode projects", () => {
    const cloudDual = {
      writeMode: "dual" as const,
      cloudRegion: "EU",
      exemptProjectIds: ["project-exempt"],
      projectId: "project-1",
    };
    expect(tracingOnboardingReadsLegacyTraces(cloudDual)).toBe(false);
    expect(
      tracingOnboardingReadsLegacyTraces({
        ...cloudDual,
        projectId: "project-exempt",
      }),
    ).toBe(true);
    expect(
      tracingOnboardingReadsLegacyTraces({
        ...cloudDual,
        cloudRegion: undefined,
      }),
    ).toBe(true);
    expect(
      tracingOnboardingReadsLegacyTraces({ ...cloudDual, writeMode: "legacy" }),
    ).toBe(true);
    expect(
      tracingOnboardingReadsLegacyTraces({
        ...cloudDual,
        writeMode: "events_only",
        cloudRegion: undefined,
      }),
    ).toBe(false);
  });
});
