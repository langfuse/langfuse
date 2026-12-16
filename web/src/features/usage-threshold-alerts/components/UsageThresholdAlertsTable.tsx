import { Edit, Trash2 } from "@langfuse/icons";
import { formatDistanceToNow } from "date-fns";
import { type RouterOutputs } from "@/src/utils/api";
import { TableCard } from "@/src/components/TableCard/TableCard";
import { type AsyncTableData } from "@/src/components/design-system/table/Table";
import { type LangfuseColumnDef } from "@/src/components/table/types";
import { createNumberTableColumn } from "@/src/components/design-system/table/columns/createNumberTableColumn";
import { createStatusTableColumn } from "@/src/components/design-system/table/columns/createStatusTableColumn";
import { createTextTableColumn } from "@/src/components/design-system/table/columns/createTextTableColumn";

export type UsageThresholdAlertRow = Pick<
  RouterOutputs["usageThresholdAlerts"]["listByOrg"][number],
  | "id"
  | "title"
  | "projectId"
  | "projectName"
  | "threshold"
  | "period"
  | "triggeredAt"
  | "isTriggeredInCurrentPeriod"
>;

const PERIOD_LABELS: Record<UsageThresholdAlertRow["period"], string> = {
  BILLING_MONTH: "Billing month",
  DAY: "Daily (UTC)",
};

export function UsageThresholdAlertsTable({
  data,
  showScopeColumn,
  canManage,
  onEdit,
  onDelete,
}: {
  data: AsyncTableData<UsageThresholdAlertRow[]>;
  showScopeColumn: boolean;
  canManage: boolean;
  onEdit: (id: string) => void;
  onDelete: (id: string) => void;
}) {
  const columns: LangfuseColumnDef<UsageThresholdAlertRow>[] = [
    createTextTableColumn<UsageThresholdAlertRow>({
      accessorKey: "title",
      header: "Title",
      size: 180,
    }),
    ...(showScopeColumn
      ? [
          createTextTableColumn<UsageThresholdAlertRow>({
            id: "scope",
            accessorFn: (row) =>
              row.projectName ? `Project: ${row.projectName}` : "Organization",
            header: "Scope",
            size: 160,
          }),
        ]
      : []),
    createTextTableColumn<UsageThresholdAlertRow>({
      id: "period",
      accessorFn: (row) => PERIOD_LABELS[row.period],
      header: "Period",
      size: 130,
    }),
    createNumberTableColumn<UsageThresholdAlertRow>({
      accessorFn: (row) => row.threshold,
      id: "threshold",
      header: "Threshold (billable units)",
      size: 180,
      formatter: (amount) => Math.round(amount).toLocaleString("en-US"),
    }),
    createStatusTableColumn<UsageThresholdAlertRow, boolean>({
      id: "status",
      accessorFn: (row) => row.isTriggeredInCurrentPeriod,
      header: "Status",
      size: 110,
      isLive: false,
      getStatus: (isTriggered) => (isTriggered ? "triggered" : "active"),
    }),
    {
      accessorKey: "lastTriggered",
      id: "lastTriggered",
      header: "Last triggered",
      size: 150,
      cell: ({ row }) =>
        row.original.triggeredAt
          ? formatDistanceToNow(new Date(row.original.triggeredAt), {
              addSuffix: true,
            })
          : "Never",
    },
  ];

  return (
    <TableCard
      tableName="usage-threshold-alerts"
      columnVisibilityKey="usage-threshold-alertsColumnVisibility"
      columns={columns}
      data={data}
      actions={
        canManage
          ? (row) => [
              {
                id: "edit",
                type: "item",
                title: "Edit",
                icon: Edit,
                onClick: () => onEdit(row.id),
              },
              {
                id: "delete",
                type: "item",
                title: "Delete",
                icon: Trash2,
                variant: "destructive",
                onClick: () => onDelete(row.id),
              },
            ]
          : undefined
      }
    />
  );
}
