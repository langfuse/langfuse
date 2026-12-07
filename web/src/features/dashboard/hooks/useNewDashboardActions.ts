import { useRouter } from "next/router";
import { useSession } from "next-auth/react";
import { api } from "@/src/utils/api";
import { showErrorToast } from "@/src/features/notifications/showErrorToast";
import { showSuccessToast } from "@/src/features/notifications/showSuccessToast";
import { usePostHogClientCapture } from "@/src/features/posthog-analytics/usePostHogClientCapture";
import { getNewDashboardName } from "@/src/features/dashboard/utils/newDashboardName";
import { classifyTrpcToastError } from "@/src/utils/trpcErrorClassification";

/** Creates a dashboard, blank or from a template, and opens it. */
export function useNewDashboardActions(projectId: string) {
  const router = useRouter();
  const utils = api.useUtils();
  const session = useSession();
  const capture = usePostHogClientCapture();

  const openCreated = (source: "blank" | "template", dashboardId: string) => {
    capture("dashboard:new_dashboard_started", { source });
    showSuccessToast({
      operation: source === "template" ? "dashboard.clone" : "dashboard.create",
      title: "Dashboard created",
      description: "Your new dashboard has been created successfully",
    });
    router.push(
      `/project/${projectId}/dashboards/${encodeURIComponent(dashboardId)}`,
    );
  };

  const createDashboard = api.dashboard.createDashboard.useMutation({
    onSuccess: (dashboard) => {
      utils.dashboard.allDashboards.invalidate();
      // The new dashboard opens without a loading state.
      utils.dashboard.getDashboard.setData(
        { projectId, dashboardId: dashboard.id },
        dashboard,
      );
      openCreated("blank", dashboard.id);
    },
    onError: (error) => {
      showErrorToast(
        "Error creating dashboard",
        error.message,
        classifyTrpcToastError(error, "dashboard.create"),
      );
    },
  });

  const cloneDashboard = api.dashboard.cloneDashboard.useMutation({
    onSuccess: (dashboard) => {
      utils.dashboard.invalidate();
      openCreated("template", dashboard.id);
    },
    onError: (error) => {
      showErrorToast(
        "Failed to clone dashboard",
        error.message,
        classifyTrpcToastError(error, "dashboard.clone"),
      );
    },
  });

  // Read from the mutation cache: a second click can land before the pending state renders.
  const isCreating = () =>
    utils.dashboard.createDashboard.isMutating() +
      utils.dashboard.cloneDashboard.isMutating() >
    0;

  return {
    isPending: createDashboard.isPending || cloneDashboard.isPending,
    hasCreated: createDashboard.isSuccess || cloneDashboard.isSuccess,
    createBlank: (onCreated: () => void) => {
      if (isCreating()) return;
      createDashboard.mutate(
        {
          projectId,
          name: getNewDashboardName(session.data?.user?.name, new Date()),
          description: "",
        },
        { onSuccess: onCreated },
      );
    },
    createFromTemplate: (dashboardId: string, onCreated: () => void) => {
      if (isCreating()) return;
      cloneDashboard.mutate(
        { projectId, dashboardId },
        { onSuccess: onCreated },
      );
    },
  };
}
