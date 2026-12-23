import { useState } from "react";
import { useRouter } from "next/router";
import { useSession } from "next-auth/react";
import { api, reportTrpcErrorWithoutToast } from "@/src/utils/api";
import { usePostHogClientCapture } from "@/src/features/posthog-analytics/usePostHogClientCapture";
import { getNewDashboardName } from "@/src/features/dashboard/utils/newDashboardName";
import { formatDashboardActionError } from "@/src/features/dashboard/lib/formatDashboardError";

/** Creates a dashboard, blank or from a template, and opens it. */
export function useNewDashboardActions(projectId: string) {
  const router = useRouter();
  const utils = api.useUtils();
  const session = useSession();
  const capture = usePostHogClientCapture();
  const [error, setError] = useState<string | null>(null);

  const openCreated = (source: "blank" | "template", dashboardId: string) => {
    capture("dashboard:new_dashboard_started", { source });
    router.push(
      `/project/${projectId}/dashboards/${encodeURIComponent(dashboardId)}`,
    );
  };

  const createDashboard = api.dashboard.createDashboard.useMutation({
    onSuccess: (dashboard) => {
      setError(null);
      utils.dashboard.allDashboards.invalidate();
      // The new dashboard opens without a loading state.
      utils.dashboard.getDashboard.setData(
        { projectId, dashboardId: dashboard.id },
        dashboard,
      );
      openCreated("blank", dashboard.id);
    },
    onError: (err) => {
      reportTrpcErrorWithoutToast(err, "dashboards");
      setError(
        formatDashboardActionError(
          err,
          "Couldn't create dashboard. Please try again.",
        ),
      );
    },
  });

  const cloneDashboard = api.dashboard.cloneDashboard.useMutation({
    onSuccess: (dashboard) => {
      setError(null);
      utils.dashboard.invalidate();
      openCreated("template", dashboard.id);
    },
    onError: (err) => {
      reportTrpcErrorWithoutToast(err, "dashboards");
      setError(
        formatDashboardActionError(
          err,
          "Couldn't create dashboard from template. Please try again.",
        ),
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
    error,
    clearError: () => setError(null),
    createBlank: (onCreated: () => void) => {
      if (isCreating()) return;
      setError(null);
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
      setError(null);
      cloneDashboard.mutate(
        { projectId, dashboardId },
        { onSuccess: onCreated },
      );
    },
  };
}
