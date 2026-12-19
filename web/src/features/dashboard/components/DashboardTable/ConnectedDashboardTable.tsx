/* eslint-disable @typescript-eslint/no-deprecated -- Legacy UI usage retained during migration to design-system components. */
import { useHasProjectAccess } from "@/src/features/rbac/utils/checkProjectAccess";
import { useEffect, useMemo, useState } from "react";
import useProjectIdFromURL from "@/src/hooks/useProjectIdFromURL";
import { useOrderByState } from "@/src/features/orderBy/hooks/useOrderByState";
import { NumberParam, useQueryParams, withDefault } from "use-query-params";
import { api, reportTrpcErrorWithoutToast } from "@/src/utils/api";
import { safeExtract } from "@/src/utils/map-utils";
import { useDetailPageLists } from "@/src/features/navigate-detail-pages/DetailPageListsProvider";
import { usePostHogClientCapture } from "@/src/features/posthog-analytics/usePostHogClientCapture";
import { EditDialogDashboardContent } from "@/src/features/dashboard/components/EditDialogDashboardContent";
import { ConnectedCloneDashboardDialogController } from "@/src/features/dashboard/components/ConnectedCloneDashboardDialogController";
import { useRouter } from "next/router";
import { DialogController } from "@/src/components/ui/dialog";
import { Banner } from "@/src/components/design-system/Banner/Banner";
import { ConfirmationDialogController } from "@/src/components/design-system/ConfirmationDialogController/ConfirmationDialogController";
import { InlineErrorState } from "@/src/components/design-system/InlineErrorState/InlineErrorState";
import { PaginationBar } from "@/src/components/design-system/PaginationBar/PaginationBar";
import { type AsyncTableData } from "@/src/components/design-system/table/Table";
import { formatDashboardActionError } from "@/src/features/dashboard/lib/formatDashboardError";
import { assertUnreachable } from "@/src/utils/types";
import { DashboardTable, type DashboardTableRow } from "./DashboardTable";

export function ConnectedDashboardTable() {
  const projectId = useProjectIdFromURL() as string;
  const { setDetailPageList } = useDetailPageLists();
  const router = useRouter();
  const utils = api.useUtils();
  const capture = usePostHogClientCapture();
  const hasAccess = useHasProjectAccess({ projectId, scope: "dashboards:CUD" });
  const [selectedDashboard, setSelectedDashboard] =
    useState<DashboardTableRow | null>(null);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const cloneDashboard = api.dashboard.cloneDashboard.useMutation({
    onSuccess: () => {
      setActionError(null);
      utils.dashboard.invalidate();
    },
    onError: (error) => {
      reportTrpcErrorWithoutToast(error, "dashboards");
      setActionError(
        formatDashboardActionError(
          error,
          "Couldn't clone dashboard. Please try again.",
        ),
      );
    },
  });
  const deleteDashboard = api.dashboard.delete.useMutation({
    onSuccess: () => {
      setDeleteError(null);
      capture("dashboard:delete_dashboard_button_click");
      utils.dashboard.invalidate();
    },
    onError: (error) => {
      reportTrpcErrorWithoutToast(error, "dashboards");
      setDeleteError(
        formatDashboardActionError(
          error,
          "Couldn't delete dashboard. Please try again.",
        ),
      );
    },
  });

  const [orderByState, setOrderByState] = useOrderByState({
    column: "updatedAt",
    order: "DESC",
  });
  const [paginationState, setPaginationState] = useQueryParams({
    pageIndex: withDefault(NumberParam, 0),
    pageSize: withDefault(NumberParam, 50),
  });

  const dashboards = api.dashboard.allDashboards.useQuery(
    {
      page: paginationState.pageIndex,
      limit: paginationState.pageSize,
      projectId: projectId as string, // Typecast as query is enabled only when projectId is present
      orderBy: orderByState,
    },
    {
      enabled: Boolean(projectId),
      meta: { silentAllErrors: true },
      trpc: {
        context: {
          skipBatch: true,
        },
      },
    },
  );

  useEffect(() => {
    if (!dashboards.data) return;

    const pageCount = Math.max(
      1,
      Math.ceil(dashboards.data.totalCount / paginationState.pageSize),
    );
    if (paginationState.pageIndex < pageCount) return;

    setPaginationState({ ...paginationState, pageIndex: 0 });
  }, [dashboards.data, paginationState, setPaginationState]);

  useEffect(() => {
    if (dashboards.isSuccess) {
      setDetailPageList(
        "dashboards",
        dashboards.data?.dashboards.map((d) => ({ id: d.id })),
      );
    }
  }, [dashboards.isSuccess, dashboards.data, setDetailPageList]);

  const {
    status: dashboardStatus,
    data: dashboardData,
    error: dashboardError,
  } = dashboards;
  const tableData = useMemo<AsyncTableData<DashboardTableRow[]>>(() => {
    if (dashboardData) {
      return {
        status: "success",
        data: safeExtract(dashboardData, "dashboards", []),
      };
    }
    if (dashboardStatus === "pending") return { status: "loading" };
    if (dashboardStatus === "error") {
      return { status: "error", error: dashboardError.message };
    }
    if (dashboardStatus === "success") {
      return {
        status: "success",
        data: safeExtract(dashboardData, "dashboards", []),
      };
    }

    return assertUnreachable(dashboardStatus);
  }, [dashboardData, dashboardError, dashboardStatus]);

  return (
    <ConnectedCloneDashboardDialogController>
      {({ openDialog: openCloneFirstDialog }) => (
        <DialogController
          closeOnInteractionOutside={false}
          size="default"
          renderContent={({ closeDialog }) =>
            selectedDashboard ? (
              <EditDialogDashboardContent
                closeDialog={closeDialog}
                projectId={projectId}
                dashboardId={selectedDashboard.id}
                initialName={selectedDashboard.name}
                initialDescription={selectedDashboard.description}
              />
            ) : null
          }
        >
          {({ openDialog: openEditDialog }) => (
            <ConfirmationDialogController
              title="Delete dashboard"
              text="This action cannot be undone. It permanently deletes this dashboard."
              confirmLabel="Delete dashboard"
              variant="destructive"
              loading={deleteDashboard.isPending}
              error={deleteError ?? undefined}
              onAfterDismiss={() => setDeleteError(null)}
              onConfirm={async () => {
                if (!selectedDashboard) return;
                setDeleteError(null);

                await deleteDashboard.mutateAsync({
                  projectId,
                  dashboardId: selectedDashboard.id,
                });
              }}
            >
              {({ openDialog: openDeleteDialog }) => (
                <div className="flex min-h-0 flex-1 flex-col">
                  {actionError ? (
                    <div className="px-4 pt-3">
                      <Banner
                        variant="error"
                        onDismiss={() => setActionError(null)}
                      >
                        {actionError}
                      </Banner>
                    </div>
                  ) : null}
                  {dashboardStatus === "error" && !dashboardData ? (
                    <div className="flex flex-1 items-center justify-center p-8">
                      <InlineErrorState
                        message="Couldn't load dashboards"
                        onRetry={() => {
                          dashboards.refetch();
                        }}
                        isRetrying={dashboards.isFetching}
                      />
                    </div>
                  ) : (
                    <>
                      <DashboardTable
                        projectId={projectId}
                        topBorder={false}
                        hasAccess={hasAccess}
                        loadingRowCount={Math.min(paginationState.pageSize, 8)}
                        onEdit={(dashboard) => {
                          setSelectedDashboard(dashboard);
                          if (dashboard.owner === "PROJECT") {
                            openEditDialog();
                            return;
                          }

                          capture("dashboard:locked_edit_attempt", {
                            dashboard_id: dashboard.id,
                            attempt: "list_edit",
                            surface: "list",
                          });
                          openCloneFirstDialog({
                            projectId,
                            dashboardId: dashboard.id,
                            dashboardName: dashboard.name,
                          });
                        }}
                        onClone={(dashboard) => {
                          setActionError(null);
                          cloneDashboard.mutate(
                            {
                              projectId,
                              dashboardId: dashboard.id,
                            },
                            {
                              onSuccess: () => {
                                capture("dashboard:clone_dashboard", {
                                  source: "list_clone_button",
                                  dashboardId: dashboard.id,
                                  owner: dashboard.owner,
                                });
                              },
                            },
                          );
                        }}
                        onDelete={(dashboard) => {
                          setDeleteError(null);
                          setSelectedDashboard(dashboard);
                          capture("dashboard:delete_dashboard_form_open");
                          openDeleteDialog();
                        }}
                        data={tableData}
                        orderBy={orderByState}
                        setOrderBy={setOrderByState}
                        onRowClick={(row) => {
                          router.push(
                            `/project/${projectId}/dashboards/${encodeURIComponent(row.id)}`,
                          );
                        }}
                      />
                      <PaginationBar
                        mode="offset"
                        totalCount={dashboards.data?.totalCount ?? null}
                        onChange={setPaginationState}
                        state={paginationState}
                      />
                    </>
                  )}
                </div>
              )}
            </ConfirmationDialogController>
          )}
        </DialogController>
      )}
    </ConnectedCloneDashboardDialogController>
  );
}
