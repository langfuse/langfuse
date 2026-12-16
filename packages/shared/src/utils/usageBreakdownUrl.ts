/** Element id of the per-project usage section on the billing and usage settings pages. */
export const USAGE_BY_PROJECT_SECTION_ID = "usage-by-project";

/** Query parameter that preselects and highlights one project in that section. */
export const USAGE_BREAKDOWN_PROJECT_PARAM = "projectId";

/**
 * @knipignore Email deep links that open the organization usage breakdown import this.
 */
export function buildUsageBreakdownUrl({
  orgId,
  projectId,
  baseUrl = "",
}: {
  orgId: string;
  projectId?: string;
  baseUrl?: string;
}): string {
  const path = `/organization/${encodeURIComponent(orgId)}/settings/billing`;
  const query = projectId
    ? `?${USAGE_BREAKDOWN_PROJECT_PARAM}=${encodeURIComponent(projectId)}`
    : "";
  return `${baseUrl.replace(/\/+$/, "")}${path}${query}#${USAGE_BY_PROJECT_SECTION_ID}`;
}
