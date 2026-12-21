import { Badge } from "@/src/components/design-system/Badge/Badge";
import { type AsyncTableData } from "@/src/components/design-system/table/Table";
import {
  TableCard,
  type TableCardProps,
} from "@/src/components/TableCard/TableCard";
import { type RouterOutputs } from "@/src/utils/api";

import { formatApprovedToolLabel } from "../../../../fns/formatApprovedToolLabel";
import { HaloRunStatus } from "../../../HaloRunStatus/HaloRunStatus";

type HaloAutomationRun =
  RouterOutputs["inAppAgent"]["automations"]["history"]["runs"][number];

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
    id: "approvedTools",
    accessorKey: "approvedTools",
    header: "Write tools",
    size: 160,
    cell: ({ row: { original: run } }) => {
      if (run.approvedTools.length === 0) {
        return <span className="text-muted-foreground">Read-only</span>;
      }
      const labels = run.approvedTools.map((toolName) =>
        formatApprovedToolLabel(toolName),
      );
      return (
        <div className="flex items-center gap-1" title={labels.join(", ")}>
          <Badge color="filled" text={labels[0]} />
          {labels.length > 1 && (
            <span className="text-muted-foreground text-xs">
              +{labels.length - 1}
            </span>
          )}
        </div>
      );
    },
  },
  {
    id: "finished",
    accessorKey: "finishedAt",
    header: "Finished",
    size: 180,
    cell: ({ row }) => row.original.finishedAt?.toLocaleString() ?? "—",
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
