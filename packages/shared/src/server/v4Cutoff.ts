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
 * tracingOnboardingReadsEvents decides whether the tracing onboarding check reads
 * the events table instead of the legacy traces table. In dual mode, non-exempt
 * Langfuse Cloud projects read events because their v4 UI does too.
 */
export function tracingOnboardingReadsEvents(params: {
  writeMode: "legacy" | "dual" | "events_only";
  cloudRegion: string | undefined;
  exemptProjectIds: readonly string[];
  projectId: string;
}): boolean {
  if (params.writeMode === "events_only") return true;
  if (params.writeMode === "legacy") return false;
  return isV4CutoffActive({ ...params, enabled: "true" });
}
