import { formatUsd } from "@/src/fns/formatting/formatUsd.pure";
import { Edit, Trash2 } from "@langfuse/icons";
import { type RouterOutputs } from "@/src/utils/api";
import { format, formatDistanceToNow } from "date-fns";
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
  threshold: number; // USD
  currentPeriodStart: Date | null;
};

function LastTriggeredCell({
  triggeredAt,
  currentPeriodStart,
}: {
  triggeredAt: Date | null;
  currentPeriodStart: Date | null;
}) {
  if (!triggeredAt) {
    return <>Never</>;
  }
  const triggeredDate = new Date(triggeredAt);
  if (currentPeriodStart && triggeredDate >= currentPeriodStart) {
    return <>{formatDistanceToNow(triggeredDate, { addSuffix: true })}</>;
  }
  if (currentPeriodStart) {
    return (
      <span>
        Not triggered this period · last triggered{" "}
        {format(triggeredDate, "MMM d, yyyy")}
      </span>
    );
  }
  return <>Last triggered {format(triggeredDate, "MMM d, yyyy")}</>;
}

const columns: LangfuseColumnDef<SpendAlertRow>[] = [
  createTextTableColumn<SpendAlertRow>({
    accessorKey: "title",
    header: "Title",
    size: 160,
  }),
  createNumberTableColumn<SpendAlertRow>({
    accessorFn: (row) => row.threshold,
    id: "limit",
    header: "Limit (USD)",
    size: 140,
    formatter: (amount) => formatUsd(amount, { style: "adaptive" }),
  }),
  createStatusTableColumn<SpendAlertRow, "triggered" | "active" | undefined>({
    id: "status",
    accessorFn: (row) => {
      if (!row.triggeredAt) return "active";
      if (!row.currentPeriodStart) return undefined;
      return new Date(row.triggeredAt) >= row.currentPeriodStart
        ? "triggered"
        : "active";
    },
    header: "Status",
    size: 110,
    isLive: false,
    getStatus: (status) => status ?? undefined,
  }),
  {
    accessorKey: "lastTriggered",
    id: "lastTriggered",
    header: "Last Triggered",
    size: 280,
    cell: ({ row }) => (
      <LastTriggeredCell
        triggeredAt={row.original.triggeredAt}
        currentPeriodStart={row.original.currentPeriodStart}
      />
    ),
  },
];

export function SpendAlertsTable({
  data,
  onEdit,
  onDelete,
}: {
  data: AsyncTableData<SpendAlertRow[]>;
  onEdit: (id: string) => void;
  onDelete: (id: string) => void;
}) {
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
