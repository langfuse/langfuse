/**
 * isV4CutoffActive decides one Langfuse Cloud v3 cutoff.
 * Self-hosted installs and exempt projects are never cut. Each caller passes its own switch.
 */
export function isV4CutoffActive(params: {
  cloudRegion: string | undefined;
  enabled: string | undefined;
  exemptProjectIds: readonly string[];
  projectId: string | null | undefined;
}): boolean {
  if (!params.cloudRegion) return false;
  if (params.enabled !== "true") return false;
  if (params.projectId && params.exemptProjectIds.includes(params.projectId))
    return false;
  return true;
}

/**
 * tracingOnboardingReadsLegacyTraces is the v3 branch of the tracing onboarding
 * check: legacy mode, self-hosted dual mode, and exempt Cloud projects read the
 * legacy traces table. Everyone else reads events. Delete it together with the
 * legacy tables.
 */
export function tracingOnboardingReadsLegacyTraces(params: {
  writeMode: "legacy" | "dual" | "events_only";
  cloudRegion: string | undefined;
  exemptProjectIds: readonly string[];
  projectId: string;
}): boolean {
  if (params.writeMode === "events_only") return false;
  if (params.writeMode === "legacy") return true;
  return !isV4CutoffActive({ ...params, enabled: "true" });
}
