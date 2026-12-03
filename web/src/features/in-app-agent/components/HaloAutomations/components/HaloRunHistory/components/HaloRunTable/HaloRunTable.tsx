import { useMemo } from "react";
import { type ColumnDef } from "@tanstack/react-table";
import { Button } from "@/src/components/design-system/Button/Button";
import {
  Table,
  type AsyncTableData,
} from "@/src/components/design-system/table/Table";
import { type RouterOutputs } from "@/src/utils/api";

import { HaloRunStatus } from "../../../HaloRunStatus/HaloRunStatus";

type HaloAutomationRun =
  RouterOutputs["inAppAgent"]["automations"]["history"]["runs"][number];

function runHistoryColumns(
  onViewTranscript: (runId: string) => void,
): ColumnDef<HaloAutomationRun>[] {
  return [
    {
      id: "origin",
      header: "Origin",
      size: 170,
      cell: ({ row: { original: run } }) =>
        run.occurrenceKey ? (
          "Scheduled"
        ) : (
          <span className="ph-no-capture">
            Manual · {run.triggeredByUserId ?? "Unknown user"}
          </span>
        ),
    },
    {
      id: "scheduled",
      header: "Scheduled",
      size: 230,
      cell: ({ row: { original: run } }) =>
        run.intendedLocalTime ? (
          <span className="ph-no-capture">
            {run.intendedLocalTime.replace("T", " ")} · {run.timeZone}
          </span>
        ) : (
          "—"
        ),
    },
    {
      id: "started",
      header: "Started",
      size: 180,
      cell: ({ row }) => row.original.startedAt?.toLocaleString() ?? "—",
    },
    {
      id: "finished",
      header: "Finished",
      size: 180,
      cell: ({ row }) => row.original.finishedAt?.toLocaleString() ?? "—",
    },
    {
      id: "status",
      header: "Status",
      size: 220,
      cell: ({ row: { original: run } }) => (
        <HaloRunStatus status={run.status} reason={run.reason} />
      ),
    },
    {
      id: "duration",
      header: "Duration limit",
      size: 110,
      cell: ({ row: { original: run } }) =>
        run.effectiveDurationSeconds == null
          ? "—"
          : `${run.effectiveDurationSeconds} s`,
    },
    {
      id: "transcript",
      header: "Transcript",
      size: 135,
      cell: ({ row: { original: run } }) =>
        run.conversationId && (
          <Button
            variant="text"
            text="View transcript"
            onClick={() => {
              onViewTranscript(run.id);
            }}
          />
        ),
    },
  ];
}

export function HaloRunTable({
  data,
  onViewTranscript,
}: {
  data: AsyncTableData<HaloAutomationRun[]>;
  onViewTranscript: (runId: string) => void;
}) {
  const columns = useMemo(
    () => runHistoryColumns(onViewTranscript),
    [onViewTranscript],
  );
  return (
    <Table
      tableName="Halo run history"
      columns={columns}
      data={data}
      noResultsMessage="No runs yet"
    />
  );
}
