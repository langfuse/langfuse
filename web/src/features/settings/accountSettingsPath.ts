/**
 * The settings page opened from the profile menu. Passing the current
 * organization keeps its settings in the same nav.
 */
export const accountSettingsPath = (
  organizationId?: string,
  slug = "index",
) => {
  const path = `/account/settings${slug === "index" ? "" : `/${slug}`}`;
  return organizationId
    ? `${path}?organizationId=${encodeURIComponent(organizationId)}`
    : path;
};
