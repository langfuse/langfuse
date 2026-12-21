type V4RolloutAvailabilityContext = {
  isLangfuseCloud: boolean;
  v4WriteMode: "legacy" | "dual" | "events_only";
  // Whether a dual-mode deployment lets anyone read through the v4 events
  // tables: Cloud always does, self-hosted only with
  // LANGFUSE_MIGRATION_V4_ALLOW_PREVIEW_OPT_IN=true.
  dualPreviewAvailable: boolean;
  // On Cloud, whether the user has read access to at least one project listed
  // in LANGFUSE_V4_CUTOFF_EXEMPT_PROJECT_IDS.
  hasExemptProject?: boolean;
};

export function hasV4CutoffExemptProject(
  projectIds: readonly string[],
  exemptProjectIds: readonly string[],
): boolean {
  if (projectIds.length === 0 || exemptProjectIds.length === 0) {
    return false;
  }

  const exemptProjectIdSet = new Set(exemptProjectIds);
  return projectIds.some((projectId) => exemptProjectIdSet.has(projectId));
}

export function canToggleV4({
  isLangfuseCloud,
  v4WriteMode,
  dualPreviewAvailable,
  hasExemptProject = false,
}: V4RolloutAvailabilityContext): boolean {
  if (v4WriteMode !== "dual" || !dualPreviewAvailable) {
    return false;
  }

  if (process.env.NEXT_PUBLIC_LANGFUSE_CLOUD_REGION === "DEV") {
    return true;
  }

  return isLangfuseCloud ? hasExemptProject : true;
}

/**
 * Whether this deployment shows the v4 migration/upgrade UI (sidebar "Action
 * required" pill, the per-project chips and banner on the organization
 * overview, the migration panel and status page) by default.
 *
 * This is a different question from `v4BetaEnabled`: the migration UI guides
 * users through work that is still pending, so it deliberately does not
 * require the user to have opted into v4 reads first — the panel is where that
 * opt-in is offered.
 *
 * - `legacy`: off. The events tables the migration surfaces read are not
 *   written, so every readiness check would come back unknown.
 * - `dual`: on Cloud only for users with access to a cutoff-exempt project; on
 *   self-hosted once the operator set ALLOW_PREVIEW_OPT_IN.
 * - `events_only`: off for self-hosted (the migration is already over) and on
 *   Cloud only for users with access to a cutoff-exempt project.
 *
 * Per-project exceptions are handled downstream by LANGFUSE_FORCE_V3_EXPERIENCE.
 */
export function isV4UpgradeUiAvailable({
  isLangfuseCloud,
  v4WriteMode,
  dualPreviewAvailable,
  hasExemptProject = false,
}: V4RolloutAvailabilityContext): boolean {
  switch (v4WriteMode) {
    case "legacy":
      return false;
    case "dual":
      return isLangfuseCloud ? hasExemptProject : dualPreviewAvailable;
    case "events_only":
      return isLangfuseCloud ? hasExemptProject : false;
  }
}
