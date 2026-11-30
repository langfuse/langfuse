import { prisma, Prisma } from "../../../db";
import { selectCuratedDashboard } from "../../../features/dashboards";
import type { DashboardDomain } from "./types";

/** Keep the previous dashboard usable until the worker has published its replacement widgets. */
export async function resolveCuratedDashboard(
  dashboard: DashboardDomain,
  enabled: boolean,
  isV4 = false,
): Promise<DashboardDomain> {
  const selected = selectCuratedDashboard(dashboard, enabled, isV4);
  if (selected === dashboard) return dashboard;
  const ids = [
    ...new Set(
      selected.definition.widgets.flatMap((placement) =>
        placement.type === "widget" ? [placement.widgetId] : [],
      ),
    ),
  ];
  const published = await prisma.dashboardWidget.count({
    where: {
      projectId: null,
      id: { in: ids },
      definition: { not: Prisma.DbNull },
    },
  });
  return published === ids.length ? selected : dashboard;
}
