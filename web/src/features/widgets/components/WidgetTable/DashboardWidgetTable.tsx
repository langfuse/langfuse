import { type WidgetDefinition } from "@langfuse/shared/dashboards";
import { useCallback, useMemo } from "react";
import { Check, Copy, CopyPlus, FileJson, Trash } from "@langfuse/icons";
import startCase from "lodash/startCase";
import { type DashboardWidgetChartType } from "@langfuse/shared/src/db";

import {
  Table,
  type TableProps,
} from "@/src/components/design-system/table/Table";
import { createDateTableColumn } from "@/src/components/design-system/table/columns/createDateTableColumn";
import { createBadgeTableColumn } from "@/src/components/design-system/table/columns/createBadgeTableColumn";
import { createLinkTableColumn } from "@/src/components/design-system/table/columns/createLinkTableColumn";
import { createTextTableColumn } from "@/src/components/design-system/table/columns/createTextTableColumn";
import { type LangfuseColumnDef } from "@/src/components/table/types";
import { dashboardWidgetChartTypeIcons } from "@/src/features/widgets/chart-library/chartTypeIcons";

const TYPE_COLUMN_SIZE = 140;

const chartTypeLabels: Record<DashboardWidgetChartType, string> = {
  LINE_TIME_SERIES: "Line Chart",
  AREA_TIME_SERIES: "Area Chart",
  BAR_TIME_SERIES: "Bar Chart",
  HORIZONTAL_BAR: "Horizontal Bar Chart",
  VERTICAL_BAR: "Vertical Bar Chart",
  PIE: "Pie Chart",
  NUMBER: "Big Number",
  HISTOGRAM: "Histogram",
  PIVOT_TABLE: "Pivot Table",
};

const chartDisplayModes: Record<DashboardWidgetChartType, string> = {
  LINE_TIME_SERIES: "Time Series",
  AREA_TIME_SERIES: "Time Series",
  BAR_TIME_SERIES: "Time Series",
  HORIZONTAL_BAR: "Total Value",
  VERTICAL_BAR: "Total Value",
  PIE: "Total Value",
  NUMBER: "Total Value",
  HISTOGRAM: "Total Value",
  PIVOT_TABLE: "Total Value",
};

const viewBadgeVariants = {
  TRACES: "blue",
  OBSERVATIONS: "teal",
  SCORES_NUMERIC: "green",
  SCORES_BOOLEAN: "violet",
  SCORES_CATEGORICAL: "pink",
  BILLABLE_UNITS: "amber",
} as const;

const chartTypeBadgeVariants = {
  LINE_TIME_SERIES: "blue",
  AREA_TIME_SERIES: "emerald",
  BAR_TIME_SERIES: "violet",
  HORIZONTAL_BAR: "teal",
  VERTICAL_BAR: "orange",
  PIE: "pink",
  NUMBER: "green",
  HISTOGRAM: "purple",
  PIVOT_TABLE: "amber",
} as const;

export type WidgetTableRow = {
  id: string;
  name: string;
  description: string;
  view: string;
  chartType: string;
  definition?: WidgetDefinition | null;
  invalid?: boolean;
  createdAt: Date;
  updatedAt: Date;
  owner: "PROJECT" | "LANGFUSE";
};

export type WidgetCopyStatus =
  | "idle"
  | "copying"
  | "copied"
  | "failed"
  | "load-failed";

function getCopyActionPresentation(status: WidgetCopyStatus): {
  title: string;
  description?: string;
} {
  switch (status) {
    case "copying":
      return { title: "Copying..." };
    case "copied":
      return { title: "Copied" };
    case "failed":
      return { title: "Couldn't copy", description: "Clipboard unavailable" };
    case "load-failed":
      return { title: "Couldn't copy", description: "Couldn't load widget" };
    case "idle":
      return { title: "Copy widget" };
  }
}

export function DashboardWidgetTable({
  projectId,
  hasCUDAccess,
  getCopyStatus,
  onCopy,
  onDelete,
  onDownload,
  onDuplicate,
  ...tableProps
}: Pick<
  TableProps<WidgetTableRow>,
  | "data"
  | "loadingRowCount"
  | "noResultsMessage"
  | "onRowClick"
  | "orderBy"
  | "setOrderBy"
  | "topBorder"
> & {
  projectId: string | undefined;
  hasCUDAccess: boolean;
  getCopyStatus?: (widgetId: string) => WidgetCopyStatus;
  onCopy: (widget: WidgetTableRow) => void;
  onDelete: (widget: WidgetTableRow) => void;
  onDownload: (widget: WidgetTableRow) => void;
  onDuplicate: (widget: WidgetTableRow) => void;
}) {
  const columns = useMemo<LangfuseColumnDef<WidgetTableRow>[]>(
    () => [
      createLinkTableColumn<WidgetTableRow>({
        accessorKey: "name",
        header: "Name",
        enableSorting: true,
        size: 200,
        getCell: (name, { row }) =>
          name
            ? {
                type: "link",
                props: {
                  path: `/project/${projectId}/widgets/${encodeURIComponent(row.original.id)}`,
                  value: name,
                },
              }
            : undefined,
      }),
      createTextTableColumn<WidgetTableRow>({
        id: "description",
        accessorFn: (widget) =>
          widget.definition?.kind === "markdown" ? "" : widget.description,
        header: "Description",
        size: 300,
      }),
      createBadgeTableColumn<WidgetTableRow>({
        range: "decorative",
        accessorKey: "view",
        header: "View Type",
        enableSorting: true,
        size: TYPE_COLUMN_SIZE,
        getBadge: (view, { row }) => ({
          value:
            row.original.definition?.kind === "markdown"
              ? "Text"
              : startCase(view.toLowerCase()),
          variant:
            viewBadgeVariants[view as keyof typeof viewBadgeVariants] ?? "blue",
        }),
      }),
      createBadgeTableColumn<WidgetTableRow>({
        range: "decorative",
        accessorKey: "chartType",
        header: "Chart Type",
        enableSorting: true,
        size: TYPE_COLUMN_SIZE,
        getBadge: (chartType, { row }) => ({
          value:
            row.original.definition?.kind === "markdown"
              ? "Markdown"
              : chartTypeLabels[chartType as DashboardWidgetChartType],
          variant:
            chartTypeBadgeVariants[chartType as DashboardWidgetChartType],
          icon: dashboardWidgetChartTypeIcons[
            chartType as DashboardWidgetChartType
          ],
        }),
      }),
      createBadgeTableColumn<WidgetTableRow>({
        range: "decorative",
        accessorFn: (row) => {
          if (row.invalid) return "Invalid configuration";
          if (row.definition?.kind === "markdown") return "Text";
          if (row.definition?.kind === "multiQuery")
            return `${row.definition.config.queries.length} series`;
          return chartDisplayModes[row.chartType as DashboardWidgetChartType];
        },
        id: "displayMode",
        header: "Display Mode",
        enableSorting: true,
        size: TYPE_COLUMN_SIZE,
        getBadge: (displayMode) => ({
          value: displayMode,
          variant: displayMode === "Time Series" ? "blue" : "teal",
          icon:
            displayMode === "Time Series"
              ? dashboardWidgetChartTypeIcons.LINE_TIME_SERIES
              : dashboardWidgetChartTypeIcons.NUMBER,
        }),
      }),
      createDateTableColumn<WidgetTableRow>({
        accessorKey: "createdAt",
        header: "Created At",
        enableSorting: true,
        mode: "relative",
        size: 100,
      }),
      createDateTableColumn<WidgetTableRow>({
        accessorKey: "updatedAt",
        header: "Updated At",
        enableSorting: true,
        mode: "relative",
        size: 100,
      }),
    ],
    [projectId],
  );
  const actions = useCallback<
    NonNullable<TableProps<WidgetTableRow>["actions"]>
  >(
    (row) => {
      const copyStatus = getCopyStatus?.(row.id) ?? "idle";
      const copyPresentation = getCopyActionPresentation(copyStatus);
      return [
        {
          id: "copy",
          type: "item",
          title: copyPresentation.title,
          description: copyPresentation.description,
          icon: copyStatus === "copied" ? Check : Copy,
          disabled: row.invalid
            ? { reason: "Repair this widget's configuration before copying it" }
            : undefined,
          onClick: () => {
            if (copyStatus !== "copying") {
              onCopy(row);
            }
            return false;
          },
        },
        {
          id: "clone",
          type: "item",
          title: "Clone",
          icon: CopyPlus,
          disabled: (() => {
            if (row.invalid)
              return {
                reason: "Repair this widget's configuration before cloning it",
              };
            if (!hasCUDAccess)
              return {
                reason: "You do not have permission to clone widgets",
              };
            return undefined;
          })(),
          onClick: () => onDuplicate(row),
        },
        {
          id: "download",
          type: "item",
          title: "Download as JSON",
          icon: FileJson,
          disabled: row.invalid
            ? { reason: "This widget's configuration cannot be exported" }
            : undefined,
          onClick: () => onDownload(row),
        },
        { id: "delete-separator", type: "separator" },
        {
          id: "delete",
          type: "item",
          title: "Delete",
          icon: Trash,
          variant: "destructive",
          disabled:
            hasCUDAccess && row.owner !== "LANGFUSE"
              ? undefined
              : {
                  reason: "You do not have permission to delete this widget",
                },
          onClick: () => onDelete(row),
        },
      ];
    },
    [getCopyStatus, hasCUDAccess, onCopy, onDelete, onDownload, onDuplicate],
  );

  return (
    <Table
      tableName="widgets"
      columns={columns}
      actions={actions}
      {...tableProps}
    />
  );
}
