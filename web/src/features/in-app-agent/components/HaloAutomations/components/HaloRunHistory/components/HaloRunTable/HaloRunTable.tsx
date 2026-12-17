import { type AsyncTableData } from "@/src/components/design-system/table/Table";
import { Badge } from "@/src/components/design-system/Badge/Badge";
import {
  TableCard,
  type TableCardProps,
} from "@/src/components/TableCard/TableCard";
import { type RouterOutputs } from "@/src/utils/api";

import { HaloRunStatus } from "../../../HaloRunStatus/HaloRunStatus";

type HaloAutomationRun =
  RouterOutputs["inAppAgent"]["automations"]["history"]["runs"][number];

const notificationBadgeProps = {
  DELIVERED: { text: "Delivered", color: "success" },
  PENDING: { text: "Pending", color: "filled" },
  FAILED: { text: "Failed", color: "error" },
} as const satisfies Record<
  NonNullable<HaloAutomationRun["notification"]>["status"],
  React.ComponentProps<typeof Badge>
>;

const columns: TableCardProps<HaloAutomationRun>["columns"] = [
  {
    id: "started",
    accessorKey: "startedAt",
    header: "Started",
    size: 180,
    cell: ({ row }) => row.original.startedAt?.toLocaleString() ?? "—",
  },
  {
    id: "status",
    accessorKey: "status",
    header: "Status",
    size: 100,
    cell: ({ row: { original: run } }) => (
      <HaloRunStatus status={run.status} reason={run.reason} />
    ),
  },
  {
    id: "origin",
    accessorKey: "occurrenceKey",
    header: "Origin",
    size: 150,
    cell: ({ row: { original: run } }) =>
      run.occurrenceKey ? (
        "Scheduled"
      ) : (
        <span className="ph-no-capture">
          Manual · {run.manuallyTriggeredByUserId ?? "Unknown user"}
        </span>
      ),
  },
  {
    id: "scheduled",
    accessorKey: "scheduledAt",
    header: "Scheduled",
    size: 230,
    cell: ({ row: { original: run } }) =>
      run.scheduledAt?.toLocaleString() ?? "—",
  },
  {
    id: "finished",
    accessorKey: "finishedAt",
    header: "Finished",
    size: 180,
    cell: ({ row }) => row.original.finishedAt?.toLocaleString() ?? "—",
  },
  {
    id: "notification",
    accessorKey: "notification",
    header: "Notification",
    size: 120,
    cell: ({ row: { original: run } }) =>
      run.notification ? (
        <Badge {...notificationBadgeProps[run.notification.status]} />
      ) : (
        "—"
      ),
  },
];

export function HaloRunTable({
  data,
  onViewTranscript,
}: {
  data: AsyncTableData<HaloAutomationRun[]>;
  onViewTranscript: (runId: string) => void;
}) {
  return (
    <TableCard
      enableColumnResizing={false}
      tableName="Halo run history"
      columns={columns}
      data={data}
      isRowClickable={(run) => Boolean(run.conversationId)}
      onRowClick={(run) => {
        onViewTranscript(run.id);
      }}
      noResultsMessage="No runs yet"
    />
  );
}
