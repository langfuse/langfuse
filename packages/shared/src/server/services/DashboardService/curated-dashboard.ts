import { env } from "../../../env";
import {
  curatedDashboardWidgets,
  selectCuratedDashboard,
} from "../../../features/dashboards";
import { projectedWidget } from "./widget-definition-storage";
import { WidgetDomainSchema, type DashboardDomain } from "./types";

/** Managed definitions travel with the application version that reads them. */
export function getCuratedWidget(widgetId: string) {
  const widget = curatedDashboardWidgets.find(({ id }) => id === widgetId);
  if (!widget) return null;
  return WidgetDomainSchema.parse({
    ...projectedWidget(widget.definition),
    id: widget.id,
    definition: widget.definition,
    createdAt: new Date(widget.createdAt),
    updatedAt: new Date(widget.updatedAt),
    createdBy: null,
    updatedBy: null,
    projectId: null,
    owner: "LANGFUSE",
    invalid: false,
    // Catalog publication identifies the revision for an in-flight edit.
    revision: new Date(widget.updatedAt).getTime(),
  });
}

export function resolveCuratedDashboard(
  dashboard: DashboardDomain,
  isV4 = false,
): DashboardDomain {
  return selectCuratedDashboard(
    dashboard,
    isV4,
    env.LANGFUSE_MIGRATION_V4_WRITE_MODE !== "legacy",
  );
}
