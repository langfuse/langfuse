import { formatUsd } from "@/src/fns/formatting/formatUsd.pure";
import { Edit, Trash2 } from "@langfuse/icons";
import { type RouterOutputs } from "@/src/utils/api";
import { formatDistanceToNow } from "date-fns";
import { TableCard } from "@/src/components/TableCard/TableCard";
import { type AsyncTableData } from "@/src/components/design-system/table/Table";
import { type LangfuseColumnDef } from "@/src/components/table/types";
import { createNumberTableColumn } from "@/src/components/design-system/table/columns/createNumberTableColumn";
import { createStatusTableColumn } from "@/src/components/design-system/table/columns/createStatusTableColumn";
import { createTextTableColumn } from "@/src/components/design-system/table/columns/createTextTableColumn";

export type SpendAlertRow = Pick<
  RouterOutputs["spendAlerts"]["getSpendAlerts"][number],
  "id" | "title" | "triggeredAt"
> & {
  type?: "SPEND" | "UNITS";
  threshold: number; // USD or billable units depending on type
};

export function SpendAlertsTable({
  data,
  alertType = "SPEND",
  onEdit,
  onDelete,
}: {
  data: AsyncTableData<SpendAlertRow[]>;
  alertType?: "SPEND" | "UNITS";
  onEdit: (id: string) => void;
  onDelete: (id: string) => void;
}) {
  const isUnits = alertType === "UNITS";
  const columns: LangfuseColumnDef<SpendAlertRow>[] = [
    createTextTableColumn<SpendAlertRow>({
      accessorKey: "title",
      header: "Title",
      size: 160,
    }),
    createNumberTableColumn<SpendAlertRow>({
      accessorFn: (row) => row.threshold,
      id: "limit",
      header: isUnits ? "Limit (billable units)" : "Limit (USD)",
      size: 160,
      formatter: (amount) =>
        isUnits
          ? Math.round(amount).toLocaleString("en-US")
          : formatUsd(amount, { style: "adaptive" }),
    }),
    createStatusTableColumn<SpendAlertRow, Date>({
      id: "status",
      accessorFn: (row) => row.triggeredAt,
      header: "Status",
      size: 110,
      isLive: false,
      getStatus: (triggeredAt) => (triggeredAt ? "triggered" : "active"),
    }),
    {
      accessorKey: "lastTriggered",
      id: "lastTriggered",
      header: "Last Triggered",
      size: 160,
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
      tableName="spend-alerts"
      columnVisibilityKey="spend-alertsColumnVisibility"
      columns={columns}
      data={data}
      actions={(row) => [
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
      ]}
    />
  );
}
