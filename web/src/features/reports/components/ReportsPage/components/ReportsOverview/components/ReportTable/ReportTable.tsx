import { useMemo } from "react";
import { Lock, Trash2, Users } from "@langfuse/icons";
import { type ReportVisibility } from "@langfuse/shared";
import {
  Table,
  type AsyncTableData,
} from "@/src/components/design-system/table/Table";
import { createActorTableColumn } from "@/src/components/design-system/table/columns/createActorTableColumn";
import { createBadgeTableColumn } from "@/src/components/design-system/table/columns/createBadgeTableColumn";
import { createDateTableColumn } from "@/src/components/design-system/table/columns/createDateTableColumn";
import { createLinkTableColumn } from "@/src/components/design-system/table/columns/createLinkTableColumn";
import { normalizeReportOrderBy } from "../../fns/normalizeReportOrderBy";
import { type ReportSortOrder } from "../../fns/sortReports";
import { type ReportOverviewItem } from "../ReportCardGrid/ReportCardGrid";

type ReportTableProps = {
  reports: AsyncTableData<ReportOverviewItem[]>;
  orderBy: ReportSortOrder;
  onOrderByChange: (orderBy: ReportSortOrder) => void;
  getReportHref: (reportId: string) => string;
  currentUserId: string | undefined;
  deleteDisabled: { reason: string } | undefined;
  onRequestDelete: (target: { id: string; title: string }) => void;
};

const VISIBILITY_COLUMN_BADGES = {
  PRIVATE: { value: "Private", variant: "secondary", icon: Lock },
  PROJECT: { value: "Project", variant: "default", icon: Users },
} as const satisfies Record<
  ReportVisibility,
  { value: string; variant: "default" | "secondary"; icon: typeof Lock }
>;

export function ReportTable({
  reports,
  orderBy,
  onOrderByChange,
  getReportHref,
  currentUserId,
  deleteDisabled,
  onRequestDelete,
}: ReportTableProps) {
  const columns = useMemo(
    () => [
      createLinkTableColumn<ReportOverviewItem>({
        accessorKey: "title",
        header: "Title",
        sensitive: true,
        enableSorting: true,
        getCell: (title, { row }) => ({
          type: "link",
          props: {
            path: getReportHref(row.original.id),
            value: title ?? "",
          },
        }),
      }),
      createBadgeTableColumn<ReportOverviewItem>({
        accessorKey: "visibility",
        header: "Visibility",
        range: "neutral",
        enableSorting: false,
        getBadge: (_value, { row }) =>
          VISIBILITY_COLUMN_BADGES[row.original.visibility],
      }),
      createActorTableColumn<ReportOverviewItem>({
        id: "owner",
        header: "Owner",
        variant: "avatar",
        emptyValue: "Deleted user",
        enableSorting: false,
        accessorFn: (row) =>
          row.owner ? { type: "USER", body: row.owner } : null,
      }),
      createDateTableColumn<ReportOverviewItem>({
        accessorKey: "createdAt",
        header: "Created",
        mode: "relative",
        enableSorting: true,
      }),
      createDateTableColumn<ReportOverviewItem>({
        accessorKey: "updatedAt",
        header: "Last edited",
        mode: "relative",
        enableSorting: true,
      }),
    ],
    [getReportHref],
  );

  return (
    <Table
      tableName="reports"
      columns={columns}
      data={reports}
      orderBy={orderBy}
      setOrderBy={(next) => onOrderByChange(normalizeReportOrderBy(next))}
      topBorder={false}
      noResultsMessage="No reports yet."
      actions={(row) =>
        deleteDisabled
          ? []
          : [
              {
                type: "item",
                id: "delete",
                title: "Delete",
                icon: Trash2,
                variant: "destructive",
                disabled:
                  row.ownerId !== currentUserId
                    ? {
                        reason:
                          "Only the report creator can delete this report.",
                      }
                    : undefined,
                onClick: () =>
                  onRequestDelete({
                    id: row.id,
                    title: row.title,
                  }),
              },
            ]
      }
      actionsDisabledReason={deleteDisabled?.reason}
    />
  );
}
