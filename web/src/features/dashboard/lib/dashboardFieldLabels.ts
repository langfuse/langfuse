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
