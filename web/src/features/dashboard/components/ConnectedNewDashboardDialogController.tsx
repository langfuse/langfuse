import { type ReactNode, useRef } from "react";
import { useRouter } from "next/router";
import { useSession } from "next-auth/react";
import { LANGFUSE_HOME_DASHBOARD_ID } from "@langfuse/shared";
import { api } from "@/src/utils/api";
import { DialogController } from "@/src/components/design-system/DialogController/DialogController";
import { useInAppAiAgent } from "@/src/features/in-app-agent/components/InAppAiAgentProvider";
import { showErrorToast } from "@/src/features/notifications/showErrorToast";
import { showSuccessToast } from "@/src/features/notifications/showSuccessToast";
import { usePostHogClientCapture } from "@/src/features/posthog-analytics/usePostHogClientCapture";
import { useHasProjectAccess } from "@/src/features/rbac/utils/checkProjectAccess";
import {
  getNewDashboardName,
  getTemplateDisplayName,
} from "@/src/features/dashboard/utils/newDashboardName";
import { classifyTrpcToastError } from "@/src/utils/trpcErrorClassification";
import { NewDashboardDialog } from "./NewDashboardDialog";

type NewDashboardTemplate = { id: string; name: string };

const MAX_TEMPLATES = 4;

/** Starts a dashboard without a name step: from a Halo prompt, a Langfuse-maintained dashboard, or blank. */
export function ConnectedNewDashboardDialogController({
  projectId,
  children,
}: {
  projectId: string;
  children: (control: { openDialog: () => void }) => ReactNode;
}) {
  const createInFlightRef = useRef(false);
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

  return (
    <DialogController
      onBeforeClose={() => !createInFlightRef.current}
      renderDialog={({ closeDialog }) => (
        <ConnectedNewDashboardDialog
          projectId={projectId}
          templates={templates}
          closeDialog={closeDialog}
          onPendingChange={(isPending) => {
            createInFlightRef.current = isPending;
          }}
        />
      )}
    >
      {children}
    </DialogController>
  );
}

function ConnectedNewDashboardDialog({
  projectId,
  templates,
  closeDialog,
  onPendingChange,
}: {
  projectId: string;
  templates: NewDashboardTemplate[];
  closeDialog: () => void;
  onPendingChange: (isPending: boolean) => void;
}) {
  const router = useRouter();
  const utils = api.useUtils();
  const session = useSession();
  const capture = usePostHogClientCapture();
  const { isAvailable, openAssistant, submit } = useInAppAiAgent();

  const finish = (
    source: "blank" | "template" | "halo",
    dashboardId?: string,
  ) => {
    capture("dashboard:new_dashboard_started", { source });
    onPendingChange(false);
    closeDialog();
    if (!dashboardId) return;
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
      finish("blank", dashboard.id);
    },
    onError: (error) => {
      onPendingChange(false);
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
      finish("template", dashboard.id);
    },
    onError: (error) => {
      onPendingChange(false);
      showErrorToast(
        "Failed to clone dashboard",
        error.message,
        classifyTrpcToastError(error, "dashboard.clone"),
      );
    },
  });

  return (
    <NewDashboardDialog
      halo={isAvailable ? { openAssistant, submit } : undefined}
      templates={templates}
      disabled={
        createDashboard.isPending ||
        createDashboard.isSuccess ||
        cloneDashboard.isPending ||
        cloneDashboard.isSuccess
      }
      onHaloSubmitted={() => finish("halo")}
      onSelectTemplate={(dashboardId) => {
        onPendingChange(true);
        cloneDashboard.mutate({ projectId, dashboardId });
      }}
      onCreateBlank={() => {
        onPendingChange(true);
        createDashboard.mutate({
          projectId,
          name: getNewDashboardName(session.data?.user?.name, new Date()),
          description: "",
        });
      }}
      onCancel={closeDialog}
    />
  );
}
