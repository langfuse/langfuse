import {
  createUnstablePublicApiRoute,
  withUnstablePublicApiMiddlewares,
} from "@/src/features/public-api/server/unstable-public-api-route";
import {
  DashboardPlacementQuery,
  DeleteDashboardPlacementResponse,
  PatchDashboardPlacementBody,
  PatchDashboardPlacementResponse,
} from "@/src/features/public-api/types/unstable-dashboards";
import {
  deletePublicDashboardPlacement,
  updatePublicDashboardPlacement,
} from "@/src/features/dashboard/server/public-dashboard-service";

export default withUnstablePublicApiMiddlewares({
  PATCH: createUnstablePublicApiRoute({
    name: "Update Unstable Dashboard Placement",
    action: "dashboards:CUD",
    querySchema: DashboardPlacementQuery,
    bodySchema: PatchDashboardPlacementBody,
    responseSchema: PatchDashboardPlacementResponse,
    fn: ({ query, body, auth, ctx }) =>
      updatePublicDashboardPlacement({
        projectId: auth.scope.projectId,
        ...query,
        placement: body,
        auditScope: { ...auth.scope, auth: ctx },
      }),
  }),
  DELETE: createUnstablePublicApiRoute({
    name: "Delete Unstable Dashboard Placement",
    action: "dashboards:CUD",
    querySchema: DashboardPlacementQuery,
    responseSchema: DeleteDashboardPlacementResponse,
    fn: ({ query, auth, ctx }) =>
      deletePublicDashboardPlacement({
        projectId: auth.scope.projectId,
        ...query,
        auditScope: { ...auth.scope, auth: ctx },
      }),
  }),
});
