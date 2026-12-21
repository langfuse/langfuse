/** organizationApiKeysHref links to the org's API keys page, narrowed by the projectId query parameter when given */
export function organizationApiKeysHref({
  orgId,
  projectId,
}: {
  orgId: string;
  projectId?: string;
}): string {
  const path = `/organization/${orgId}/settings/api-keys`;
  if (!projectId) return path;
  return `${path}?${new URLSearchParams({ projectId }).toString()}`;
}
