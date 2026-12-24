/** organizationApiKeysHref links to the org's API keys page */
export function organizationApiKeysHref({ orgId }: { orgId: string }): string {
  return `/organization/${orgId}/settings/api-keys`;
}
