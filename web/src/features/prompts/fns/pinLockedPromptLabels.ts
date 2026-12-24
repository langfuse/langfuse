/**
 * Keeps locked protected labels pinned to `currentLabels` while preserving
 * edits to unlocked labels.
 */
export function pinLockedPromptLabels({
  currentLabels,
  selectedLabels,
  protectedLabels,
  hasProtectedLabelAccess,
}: {
  currentLabels: readonly string[];
  selectedLabels: readonly string[];
  protectedLabels: ReadonlySet<string>;
  hasProtectedLabelAccess: boolean;
}): string[] {
  if (hasProtectedLabelAccess) {
    return [...new Set(selectedLabels)];
  }

  return [
    ...new Set([
      ...selectedLabels.filter((label) => !protectedLabels.has(label)),
      ...currentLabels.filter((label) => protectedLabels.has(label)),
    ]),
  ];
}
