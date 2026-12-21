import { ArrowUpDown, LayoutGrid, TableIcon } from "@langfuse/icons";
import { Button } from "@/src/components/design-system/Button/Button";
import { SearchInput } from "@/src/components/design-system/fields/SearchInput/SearchInput";
import { SelectInput } from "@/src/components/design-system/fields/SelectInput/SelectInput";
import { Tabs } from "@/src/components/design-system/Tabs/Tabs";
import { type AsyncTableData } from "@/src/components/design-system/table/Table";
import { EmptyState } from "@/src/components/illustrations/EmptyState/EmptyState";
import { assertUnreachable } from "@/src/utils/types";
import {
  ReportCardGrid,
  type ReportOverviewItem,
} from "./components/ReportCardGrid/ReportCardGrid";
import {
  ReportEmptyState,
  type ReportOverviewHaloCta,
} from "./components/ReportEmptyState/ReportEmptyState";
import { ReportTable } from "./components/ReportTable/ReportTable";
import { filterReports } from "./fns/filterReports";
import {
  sortReports,
  type ReportSortColumn,
  type ReportSortOrder,
} from "./fns/sortReports";

export const REPORTS_OVERVIEW_VIEW_MODES = ["cards", "table"] as const;
export type ReportsOverviewViewMode =
  (typeof REPORTS_OVERVIEW_VIEW_MODES)[number];

export const DEFAULT_REPORTS_ORDER_BY: ReportSortOrder = {
  column: "updatedAt",
  order: "DESC",
};

type ReportSortOptionKey = `${ReportSortColumn}:${"ASC" | "DESC"}`;

const REPORT_SORT_OPTIONS: readonly {
  value: ReportSortOptionKey;
  label: string;
}[] = [
  { value: "updatedAt:DESC", label: "Last edited (newest)" },
  { value: "updatedAt:ASC", label: "Last edited (oldest)" },
  { value: "createdAt:DESC", label: "Created (newest)" },
  { value: "createdAt:ASC", label: "Created (oldest)" },
  { value: "title:ASC", label: "Title (A–Z)" },
  { value: "title:DESC", label: "Title (Z–A)" },
];

const SORT_OPTION_MAP: Record<ReportSortOptionKey, ReportSortOrder> = {
  "updatedAt:DESC": { column: "updatedAt", order: "DESC" },
  "updatedAt:ASC": { column: "updatedAt", order: "ASC" },
  "createdAt:DESC": { column: "createdAt", order: "DESC" },
  "createdAt:ASC": { column: "createdAt", order: "ASC" },
  "title:ASC": { column: "title", order: "ASC" },
  "title:DESC": { column: "title", order: "DESC" },
};

function encodeReportSortOrder(orderBy: ReportSortOrder): ReportSortOptionKey {
  return `${orderBy.column}:${orderBy.order}`;
}

function formatReportCountLabel({
  totalCount,
  visibleCount,
  isFiltered,
}: {
  totalCount: number | null;
  visibleCount: number | null;
  isFiltered: boolean;
}): string | null {
  if (totalCount === null || visibleCount === null) {
    return null;
  }
  const noun = totalCount === 1 ? "report" : "reports";
  if (isFiltered) {
    return `${visibleCount} of ${totalCount} ${noun}`;
  }
  return `${totalCount} ${noun}`;
}

type ReportsOverviewProps = {
  reports: AsyncTableData<ReportOverviewItem[]>;
  viewMode: ReportsOverviewViewMode;
  onViewModeChange: (viewMode: ReportsOverviewViewMode) => void;
  searchQuery: string;
  onSearchQueryChange: (query: string) => void;
  orderBy: ReportSortOrder;
  onOrderByChange: (orderBy: ReportSortOrder) => void;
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
  searchQuery,
  onSearchQueryChange,
  orderBy,
  onOrderByChange,
  getReportHref,
  currentUserId,
  deleteDisabled,
  onRequestDelete,
  haloCta,
}: ReportsOverviewProps) {
  if (reports.status === "success" && reports.data.length === 0) {
    return <ReportEmptyState haloCta={haloCta} />;
  }

  const visibleReports: AsyncTableData<ReportOverviewItem[]> =
    reports.status === "success"
      ? {
          status: "success",
          data: sortReports(filterReports(reports.data, searchQuery), orderBy),
        }
      : reports;

  const isFiltered = searchQuery.trim().length > 0;
  const totalCount = reports.status === "success" ? reports.data.length : null;
  const visibleCount =
    visibleReports.status === "success" ? visibleReports.data.length : null;

  const reportCountLabel = formatReportCountLabel({
    totalCount,
    visibleCount,
    isFiltered,
  });

  const isSearchEmpty =
    visibleReports.status === "success" &&
    visibleReports.data.length === 0 &&
    isFiltered;

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="border-section flex shrink-0 flex-wrap items-center justify-between gap-2 border-b px-4 py-2">
        <div className="flex min-w-0 flex-1 items-center gap-3">
          <div className="w-full max-w-xs min-w-44">
            <SearchInput
              value={searchQuery}
              onChange={onSearchQueryChange}
              onSubmit={onSearchQueryChange}
              placeholder="Search reports..."
              aria-label="Search reports"
            />
          </div>
          {reportCountLabel ? (
            <span className="text-muted-foreground hidden shrink-0 text-xs sm:inline">
              {reportCountLabel}
            </span>
          ) : null}
        </div>

        <div className="flex items-center gap-2">
          <div className="w-60">
            <SelectInput
              value={encodeReportSortOrder(orderBy)}
              onValueChange={(next) => onOrderByChange(SORT_OPTION_MAP[next])}
              options={[...REPORT_SORT_OPTIONS]}
              placeholder="Sort by"
              prefix={{ icon: ArrowUpDown, label: "Sort" }}
              aria-label="Sort reports"
            />
          </div>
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

      {isSearchEmpty ? (
        <div className="flex flex-1 flex-col items-center-safe justify-center-safe overflow-y-auto px-4 py-12">
          <EmptyState size="md">
            <EmptyState.Illustration
              drawing="noResults"
              motion="subtle"
              backdrop="none"
              accent="none"
            />
            <EmptyState.Title level="h3">No matching reports</EmptyState.Title>
            <EmptyState.Description>
              Try a different search term.
            </EmptyState.Description>
            <EmptyState.Actions>
              <Button
                variant="outline"
                size="sm"
                text="Clear search"
                onClick={() => onSearchQueryChange("")}
              />
            </EmptyState.Actions>
          </EmptyState>
        </div>
      ) : (
        renderOverviewBody({
          viewMode,
          reports: visibleReports,
          orderBy,
          onOrderByChange,
          getReportHref,
          currentUserId,
          deleteDisabled,
          onRequestDelete,
        })
      )}
    </div>
  );
}

function renderOverviewBody({
  viewMode,
  reports,
  orderBy,
  onOrderByChange,
  getReportHref,
  currentUserId,
  deleteDisabled,
  onRequestDelete,
}: Pick<
  ReportsOverviewProps,
  | "viewMode"
  | "reports"
  | "orderBy"
  | "onOrderByChange"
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
        orderBy={orderBy}
        onOrderByChange={onOrderByChange}
        getReportHref={getReportHref}
        currentUserId={currentUserId}
        deleteDisabled={deleteDisabled}
        onRequestDelete={onRequestDelete}
      />
    );
  }
  return assertUnreachable(viewMode);
}
