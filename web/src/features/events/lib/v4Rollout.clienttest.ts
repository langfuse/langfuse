// @vitest-environment node

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import {
  canToggleV4,
  hasV4CutoffExemptProject,
  isV4UpgradeUiAvailable,
} from "./v4Rollout";

describe("hasV4CutoffExemptProject", () => {
  it("returns true only when at least one project id is exempt", () => {
    expect(
      hasV4CutoffExemptProject(["proj-a", "proj-b"], ["proj-b", "proj-c"]),
    ).toBe(true);
    expect(hasV4CutoffExemptProject(["proj-a"], ["proj-b"])).toBe(false);
    expect(hasV4CutoffExemptProject([], ["proj-b"])).toBe(false);
    expect(hasV4CutoffExemptProject(["proj-a"], [])).toBe(false);
  });
});

describe("canToggleV4", () => {
  const originalRegion = process.env.NEXT_PUBLIC_LANGFUSE_CLOUD_REGION;

  beforeEach(() => {
    // Force a non-DEV cloud region so the DEV short-circuit does not apply.
    process.env.NEXT_PUBLIC_LANGFUSE_CLOUD_REGION = "US";
  });

  afterEach(() => {
    if (originalRegion === undefined) {
      delete process.env.NEXT_PUBLIC_LANGFUSE_CLOUD_REGION;
    } else {
      process.env.NEXT_PUBLIC_LANGFUSE_CLOUD_REGION = originalRegion;
    }
  });

  const toggleAllowed = (
    isLangfuseCloud: boolean,
    v4WriteMode: "legacy" | "dual" | "events_only",
    {
      allowPreviewOptIn = false,
      hasExemptProject = false,
    }: { allowPreviewOptIn?: boolean; hasExemptProject?: boolean } = {},
  ) =>
    canToggleV4({
      isLangfuseCloud,
      v4WriteMode,
      dualPreviewAvailable: isLangfuseCloud || allowPreviewOptIn,
      hasExemptProject,
    });

  it("allows toggling on Cloud dual only for users with a cutoff-exempt project", () => {
    expect(toggleAllowed(true, "dual", { hasExemptProject: false })).toBe(
      false,
    );
    expect(toggleAllowed(true, "dual", { hasExemptProject: true })).toBe(true);
  });

  it("always allows toggling in DEV region on dual mode, while keeping legacy and events_only off", () => {
    process.env.NEXT_PUBLIC_LANGFUSE_CLOUD_REGION = "DEV";

    expect(toggleAllowed(true, "dual", { hasExemptProject: false })).toBe(true);
    expect(toggleAllowed(true, "events_only", { hasExemptProject: true })).toBe(
      false,
    );
    expect(toggleAllowed(true, "legacy", { hasExemptProject: true })).toBe(
      false,
    );
  });

  it("blocks toggling on Cloud events_only and legacy even for exempt users", () => {
    expect(toggleAllowed(true, "events_only", { hasExemptProject: true })).toBe(
      false,
    );
    expect(toggleAllowed(true, "legacy", { hasExemptProject: true })).toBe(
      false,
    );
  });

  it("preserves self-hosted dual opt-in and disables toggling on legacy and events_only", () => {
    expect(toggleAllowed(false, "dual", { allowPreviewOptIn: true })).toBe(
      true,
    );
    expect(toggleAllowed(false, "dual", { allowPreviewOptIn: false })).toBe(
      false,
    );
    expect(
      toggleAllowed(false, "events_only", { allowPreviewOptIn: true }),
    ).toBe(false);
    expect(toggleAllowed(false, "legacy", { allowPreviewOptIn: true })).toBe(
      false,
    );
  });
});

describe("isV4UpgradeUiAvailable", () => {
  // dualPreviewAvailable mirrors auth.ts: Cloud always has it, self-hosted only
  // with LANGFUSE_MIGRATION_V4_ALLOW_PREVIEW_OPT_IN=true.
  const availability = (
    isLangfuseCloud: boolean,
    v4WriteMode: "legacy" | "dual" | "events_only",
    {
      allowPreviewOptIn = false,
      hasExemptProject = false,
    }: { allowPreviewOptIn?: boolean; hasExemptProject?: boolean } = {},
  ) =>
    isV4UpgradeUiAvailable({
      isLangfuseCloud,
      v4WriteMode,
      dualPreviewAvailable: isLangfuseCloud || allowPreviewOptIn,
      hasExemptProject,
    });

  it("is on for Langfuse Cloud dual and events_only only when a project is exempt", () => {
    expect(availability(true, "dual", { hasExemptProject: false })).toBe(false);
    expect(availability(true, "dual", { hasExemptProject: true })).toBe(true);
    expect(availability(true, "events_only", { hasExemptProject: false })).toBe(
      false,
    );
    expect(availability(true, "events_only", { hasExemptProject: true })).toBe(
      true,
    );
  });

  it("is on for a self-hosted dual deployment that allows the preview opt-in", () => {
    expect(availability(false, "dual", { allowPreviewOptIn: true })).toBe(true);
  });

  it("is off for a self-hosted dual deployment without the preview opt-in", () => {
    // Nobody on the deployment can move onto the v4 read path, so every call to
    // action in the migration UI would be a dead end.
    expect(availability(false, "dual", { allowPreviewOptIn: false })).toBe(
      false,
    );
  });

  it("is off for a self-hosted events_only deployment", () => {
    // The migration is already over: legacy API routes 404, legacy evaluators
    // are hidden and the legacy analytics integrations are no-ops.
    expect(
      availability(false, "events_only", {
        allowPreviewOptIn: true,
        hasExemptProject: true,
      }),
    ).toBe(false);
  });

  it("is off on legacy regardless of deployment, opt-in, or exemption", () => {
    // The events tables the migration surfaces read are not written.
    expect(availability(true, "legacy", { hasExemptProject: true })).toBe(
      false,
    );
    expect(availability(false, "legacy", { allowPreviewOptIn: true })).toBe(
      false,
    );
  });
});
