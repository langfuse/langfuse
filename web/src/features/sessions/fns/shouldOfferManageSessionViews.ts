/**
 * The manage dialog is the only place to pin Messages again or to reach
 * custom views that are not on the tab bar. Creating a view stays on the
 * tab bar when Messages is already pinned and no custom views exist.
 * An unknown count (the list is still loading) keeps the action available.
 */
export function shouldOfferManageSessionViews({
  customViewCount,
  isMessagesPinned,
}: {
  customViewCount: number | undefined;
  isMessagesPinned: boolean;
}): boolean {
  if (!isMessagesPinned) return true;
  if (customViewCount === undefined) return true;
  return customViewCount > 0;
}
