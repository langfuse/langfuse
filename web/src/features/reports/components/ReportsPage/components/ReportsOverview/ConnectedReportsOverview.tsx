import { useCallback } from "react";
import { useRouter } from "next/router";
import { useSession } from "next-auth/react";
import useLocalStorage from "@/src/components/useLocalStorage";
import { type AsyncTableData } from "@/src/components/design-system/table/Table";
import {
  useInAppAiAgent,
  useIsInAppAgentLauncherVisible,
} from "@/src/features/in-app-agent/components/InAppAiAgentProvider";
import { usePostHogClientCapture } from "@/src/features/posthog-analytics/usePostHogClientCapture";
import useProjectIdFromURL from "@/src/hooks/useProjectIdFromURL";
import { api } from "@/src/utils/api";
import { assertUnreachable } from "@/src/utils/types";
import { reportSearch } from "../../../../fns/reportSearch";
import { withReportSearch } from "../../../../fns/withReportSearch";
import { ConnectedDeleteReportDialogController } from "../../../ConnectedDeleteReportDialogController/ConnectedDeleteReportDialogController";
import {
  REPORTS_OVERVIEW_VIEW_MODES,
  ReportsOverview,
  type ReportsOverviewViewMode,
} from "./ReportsOverview";
import { type ReportOverviewItem } from "./components/ReportCardGrid/ReportCardGrid";
import { type ReportOverviewHaloCta } from "./components/ReportEmptyState/ReportEmptyState";

const REPORTS_OVERVIEW_VIEW_STORAGE_KEY = "langfuse-reports-overview-view";

function isReportsOverviewViewMode(
  value: unknown,
): value is ReportsOverviewViewMode {
  return (
    typeof value === "string" &&
    (REPORTS_OVERVIEW_VIEW_MODES as readonly string[]).includes(value)
  );
}

export function ConnectedReportsOverview() {
  const projectId = useProjectIdFromURL() ?? "";
  const { asPath } = useRouter();
  const session = useSession();
  const currentUserId = session.data?.user?.id;
  const search = reportSearch(asPath);
  const capture = usePostHogClientCapture();

  const [storedViewMode, setStoredViewMode] =
    useLocalStorage<ReportsOverviewViewMode>(
      REPORTS_OVERVIEW_VIEW_STORAGE_KEY,
      "cards",
    );
  const viewMode: ReportsOverviewViewMode = isReportsOverviewViewMode(
    storedViewMode,
  )
    ? storedViewMode
    : "cards";

  const handleViewModeChange = (nextViewMode: ReportsOverviewViewMode) => {
    if (nextViewMode === viewMode) return;
    capture("reports:view_mode_switch", {
      viewMode: nextViewMode,
      previousViewMode: viewMode,
    });
    setStoredViewMode(nextViewMode);
  };

  const reports = api.reports.list.useQuery(
    { projectId },
    { enabled: Boolean(projectId), meta: { silentAllErrors: true } },
  );

  const tableData = ((): AsyncTableData<ReportOverviewItem[]> => {
    if (reports.status === "pending") return { status: "loading" };
    if (reports.status === "error") {
      return { status: "error", error: reports.error.message };
    }
    if (reports.status === "success") {
      return { status: "success", data: reports.data };
    }
    return assertUnreachable(reports);
  })();

  const getReportHref = useCallback(
    (reportId: string) =>
      withReportSearch(
        `/project/${encodeURIComponent(projectId)}/reports/${encodeURIComponent(reportId)}`,
        search,
      ),
    [projectId, search],
  );

  const isHaloLauncherVisible = useIsInAppAgentLauncherVisible();
  const { prefillAssistant } = useInAppAiAgent();
  const haloCta: ReportOverviewHaloCta = isHaloLauncherVisible
    ? {
        status: "ready",
        onPrefill: (prompt) => {
          prefillAssistant(prompt, "reports_empty_state");
        },
      }
    : {
        status: "unavailable",
        reason: "Halo is unavailable in this project.",
      };

  return (
    <ConnectedDeleteReportDialogController
      projectId={projectId}
      surface={viewMode}
    >
      {({ deleteDisabled, openDeleteDialog }) => (
        <ReportsOverview
          reports={tableData}
          viewMode={viewMode}
          onViewModeChange={handleViewModeChange}
          getReportHref={getReportHref}
          currentUserId={currentUserId}
          deleteDisabled={deleteDisabled}
          onRequestDelete={openDeleteDialog}
          haloCta={haloCta}
        />
      )}
    </ConnectedDeleteReportDialogController>
  );
}
