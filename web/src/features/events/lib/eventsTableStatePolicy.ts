import type { OrderByState } from "@langfuse/shared";

export const defaultEventsOrderBy = {
  column: "startTime",
  order: "DESC",
} as const;

export const migrateEventsOrderBy = (orderBy: OrderByState): OrderByState =>
  orderBy?.column === "name" || orderBy?.column === "traceName"
    ? defaultEventsOrderBy
    : orderBy;

export type EventsTableStatePolicy = {
  filterStateLocation: "memory" | "urlAndSessionStorage";
  useIsolatedSearch: boolean;
  disableSavedViews: boolean;
  useHostSearchScopes: boolean;
};

export const getEventsTableStatePolicy = ({
  hideControls,
  isolateTableState,
  hasParentScope,
}: {
  hideControls: boolean;
  isolateTableState: boolean;
  hasParentScope: boolean;
}): EventsTableStatePolicy => ({
  filterStateLocation:
    hideControls || isolateTableState ? "memory" : "urlAndSessionStorage",
  useIsolatedSearch: isolateTableState,
  disableSavedViews: hideControls || isolateTableState,
  useHostSearchScopes: isolateTableState || hasParentScope,
});
