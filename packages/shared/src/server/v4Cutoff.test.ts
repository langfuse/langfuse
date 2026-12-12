import { describe, expect, it } from "vitest";

import { isV4CutoffActive, tracingOnboardingReadsEvents } from "./v4Cutoff";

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

describe("tracingOnboardingReadsEvents", () => {
  it("reads events for non-exempt Cloud projects in dual mode, legacy traces otherwise", () => {
    const cloudDual = {
      writeMode: "dual" as const,
      cloudRegion: "EU",
      exemptProjectIds: ["project-exempt"],
      projectId: "project-1",
    };
    expect(tracingOnboardingReadsEvents(cloudDual)).toBe(true);
    expect(
      tracingOnboardingReadsEvents({
        ...cloudDual,
        projectId: "project-exempt",
      }),
    ).toBe(false);
    expect(
      tracingOnboardingReadsEvents({ ...cloudDual, cloudRegion: undefined }),
    ).toBe(false);
    expect(
      tracingOnboardingReadsEvents({ ...cloudDual, writeMode: "legacy" }),
    ).toBe(false);
    expect(
      tracingOnboardingReadsEvents({
        ...cloudDual,
        writeMode: "events_only",
        cloudRegion: undefined,
      }),
    ).toBe(true);
  });
});
