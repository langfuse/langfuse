import { langfuseDashboardCatalog } from "@langfuse/shared/dashboards";
import { getTemplateDisplayName } from "@/src/features/dashboard/utils/newDashboardName";

const MAX_TEMPLATES = 4;

/** Langfuse-maintained dashboards to start a new one from, most recently updated first. They ship with the app. */
export const dashboardTemplates = langfuseDashboardCatalog.dashboards
  .toSorted((a, b) => b.updatedAt.localeCompare(a.updatedAt))
  .slice(0, MAX_TEMPLATES)
  .map(({ id, name }) => ({ id, name: getTemplateDisplayName(name) }));
