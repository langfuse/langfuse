import { useRouter } from "next/router";
import { useSession } from "next-auth/react";
import { LANGFUSE_HOME_DASHBOARD_ID } from "@langfuse/shared";
import { api } from "@/src/utils/api";
import { showErrorToast } from "@/src/features/notifications/showErrorToast";
import { showSuccessToast } from "@/src/features/notifications/showSuccessToast";
import { usePostHogClientCapture } from "@/src/features/posthog-analytics/usePostHogClientCapture";
import { useHasProjectAccess } from "@/src/features/rbac/utils/checkProjectAccess";
import {
  getNewDashboardName,
  getTemplateDisplayName,
} from "@/src/features/dashboard/utils/newDashboardName";
import { classifyTrpcToastError } from "@/src/utils/trpcErrorClassification";

const MAX_TEMPLATES = 4;

/** Templates to start a dashboard from, and the two ways to create one. A created dashboard opens right away. */
export function useNewDashboardActions(projectId: string) {
  const router = useRouter();
  const utils = api.useUtils();
  const session = useSession();
  const capture = usePostHogClientCapture();
  const hasCUDAccess = useHasProjectAccess({
    projectId,
    scope: "dashboards:CUD",
  });
  // Loaded with the page so the dialog opens with its templates in place.
  const dashboards = api.dashboard.allDashboards.useQuery(
    {
      projectId,
      page: 1,
      limit: 500,
      orderBy: { column: "updatedAt", order: "DESC" },
    },
    { enabled: Boolean(projectId) && hasCUDAccess },
  );
  const templates = (dashboards.data?.dashboards ?? [])
    .filter(
      (dashboard) =>
        dashboard.owner === "LANGFUSE" &&
        dashboard.id !== LANGFUSE_HOME_DASHBOARD_ID,
    )
    .slice(0, MAX_TEMPLATES)
    .map(({ id, name }) => ({ id, name: getTemplateDisplayName(name) }));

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
    templates,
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
