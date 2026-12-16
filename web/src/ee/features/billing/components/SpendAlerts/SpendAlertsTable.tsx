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
  "id" | "title" | "triggeredAt" | "lastTriggeredAt"
> & {
  threshold: number; // USD
};

function LastTriggeredCell({
  triggeredAt,
  lastTriggeredAt,
}: {
  triggeredAt: Date | null;
  lastTriggeredAt: Date | null;
}) {
  if (triggeredAt) {
    return (
      <>
        {formatDistanceToNow(new Date(triggeredAt), {
          addSuffix: true,
        })}
      </>
    );
  }
  if (lastTriggeredAt) {
    return (
      <div className="flex flex-col">
        <span>Not triggered this period</span>
        <span className="text-muted-foreground text-xs">
          Last triggered {format(new Date(lastTriggeredAt), "MMM d, yyyy")}{" "}
          (previous billing period)
        </span>
      </div>
    );
  }
  return <>Never</>;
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
    size: 280,
    cell: ({ row }) => (
      <LastTriggeredCell
        triggeredAt={row.original.triggeredAt}
        lastTriggeredAt={row.original.lastTriggeredAt}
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
