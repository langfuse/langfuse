import { LayoutGrid, Sparkles, TableIcon } from "@langfuse/icons";
import { Button } from "@/src/components/design-system/Button/Button";
import { Tabs } from "@/src/components/design-system/Tabs/Tabs";
import { type AsyncTableData } from "@/src/components/design-system/table/Table";
import { assertUnreachable } from "@/src/utils/types";
import {
  ReportCardGrid,
  type ReportOverviewItem,
} from "./components/ReportCardGrid/ReportCardGrid";
import {
  DEFAULT_NEW_REPORT_PROMPT,
  ReportEmptyState,
  type ReportOverviewHaloCta,
} from "./components/ReportEmptyState/ReportEmptyState";
import { ReportTable } from "./components/ReportTable/ReportTable";

export const REPORTS_OVERVIEW_VIEW_MODES = ["cards", "table"] as const;
export type ReportsOverviewViewMode =
  (typeof REPORTS_OVERVIEW_VIEW_MODES)[number];

type ReportsOverviewProps = {
  reports: AsyncTableData<ReportOverviewItem[]>;
  viewMode: ReportsOverviewViewMode;
  onViewModeChange: (viewMode: ReportsOverviewViewMode) => void;
  getReportHref: (reportId: string) => string;
  currentUserId: string | undefined;
  deleteDisabled: { reason: string } | undefined;
  onRequestDelete: (target: { id: string; title: string }) => void;
  haloCta: ReportOverviewHaloCta;
};

export function ReportsOverview({
  reports,
  viewMode,
  onViewModeChange,
  getReportHref,
  currentUserId,
  deleteDisabled,
  onRequestDelete,
  haloCta,
}: ReportsOverviewProps) {
  if (reports.status === "success" && reports.data.length === 0) {
    return <ReportEmptyState haloCta={haloCta} />;
  }

  const reportCountLabel =
    reports.status === "success"
      ? `${reports.data.length} ${reports.data.length === 1 ? "report" : "reports"}`
      : null;

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="border-section flex shrink-0 items-center justify-between gap-3 border-b px-4 py-2">
        <span className="text-muted-foreground text-xs">
          {reportCountLabel ?? "\u00A0"}
        </span>
        <div className="flex items-center gap-2">
          {haloCta.status === "ready" ? (
            <Button
              variant="outline"
              size="sm"
              icon={Sparkles}
              text="New report"
              onClick={() => haloCta.onPrefill(DEFAULT_NEW_REPORT_PROMPT)}
            />
          ) : null}
          <Tabs
            value={viewMode}
            onValueChange={(next) => {
              if (next === "cards" || next === "table") {
                onViewModeChange(next);
              }
            }}
          >
            <Tabs.List variant="inset" size="sm" aria-label="Reports view">
              <Tabs.Trigger value="cards" label="Cards" icon={LayoutGrid} />
              <Tabs.Trigger value="table" label="Table" icon={TableIcon} />
            </Tabs.List>
          </Tabs>
        </div>
      </div>

      {renderOverviewBody({
        viewMode,
        reports,
        getReportHref,
        currentUserId,
        deleteDisabled,
        onRequestDelete,
      })}
    </div>
  );
}

function renderOverviewBody({
  viewMode,
  reports,
  getReportHref,
  currentUserId,
  deleteDisabled,
  onRequestDelete,
}: Pick<
  ReportsOverviewProps,
  | "viewMode"
  | "reports"
  | "getReportHref"
  | "currentUserId"
  | "deleteDisabled"
  | "onRequestDelete"
>) {
  if (viewMode === "cards") {
    return (
      <ReportCardGrid
        reports={reports}
        getReportHref={getReportHref}
        currentUserId={currentUserId}
        deleteDisabled={deleteDisabled}
        onRequestDelete={onRequestDelete}
      />
    );
  }
  if (viewMode === "table") {
    return (
      <ReportTable
        reports={reports}
        getReportHref={getReportHref}
        currentUserId={currentUserId}
        deleteDisabled={deleteDisabled}
        onRequestDelete={onRequestDelete}
      />
    );
  }
  return assertUnreachable(viewMode);
}
