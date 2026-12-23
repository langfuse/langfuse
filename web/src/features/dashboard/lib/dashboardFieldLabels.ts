/**
 * Labels for dashboard filters and breakdowns.
 * They match the v4 observations filter bar (`eventsTableCols`).
 * Saved filters and old links still use the previous spellings in `aliases`.
 */
export const dashboardFieldLabels = {
  user: "User ID",
  session: "Session ID",
  tags: "Trace Tags",
  traceName: "Trace Name",
} as const;

export const dashboardFieldLabelAliases: Record<
  "user" | "session" | "tags",
  readonly string[]
> = {
  user: ["User"],
  session: ["Session"],
  tags: ["Tags"],
};

/**
 * Column ids stored for the three renamed dashboard filters.
 * A previous release accepts these ids and rejects the current labels.
 * The filter bar still shows the labels, and still reads the old labels.
 */
const persistedDashboardFilterColumn: Record<string, string> = {
  [dashboardFieldLabels.user]: "user",
  [dashboardFieldLabels.session]: "session",
  [dashboardFieldLabels.tags]: "tags",
};

export function dashboardFiltersForStorage<T extends { column: string }>(
  filters: readonly T[],
): T[] {
  return filters.map((filter) => {
    const column = persistedDashboardFilterColumn[filter.column];
    if (!column || column === filter.column) return filter;
    return { ...filter, column };
  });
}
