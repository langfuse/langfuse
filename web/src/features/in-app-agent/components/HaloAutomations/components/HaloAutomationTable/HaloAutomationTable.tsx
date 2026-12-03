import Link from "next/link";
import { useMemo } from "react";
import { Badge } from "@/src/components/design-system/Badge/Badge";
import {
  TableCard,
  type TableCardProps,
} from "@/src/components/TableCard/TableCard";
import { type RouterInputs, type RouterOutputs } from "@/src/utils/api";
import { HaloRunStatus } from "../HaloRunStatus/HaloRunStatus";

import { describeSchedule } from "../../fns/describeSchedule";

export type HaloAutomation =
  RouterOutputs["inAppAgent"]["automations"]["list"][number];

const buildColumns = (
  getDetailHref: HaloAutomationTableProps["getDetailHref"],
): TableCardProps<HaloAutomation>["columns"] => [
  {
    accessorKey: "name",
    header: "Name",
    size: 300,
    cell: ({ row }) => (
      <Link
        className="ph-no-capture truncate underline"
        title={row.original.name}
        href={getDetailHref(row.original.id)}
      >
        {row.original.name}
      </Link>
    ),
  },
  {
    id: "schedule",
    accessorKey: "triggers",
    header: "Schedule",
    size: 260,
    cell: ({ row: { original: automation } }) => {
      const summaries = automation.triggers.map(
        (cron) => describeSchedule(cron) ?? cron,
      );
      return (
        <div className="ph-no-capture min-w-0">
          <div className="flex gap-2" title={summaries.join("; ")}>
            <span className="truncate">{summaries[0]}</span>
            {summaries.length > 1 && (
              <span className="text-muted-foreground shrink-0">
                +{summaries.length - 1}
              </span>
            )}
          </div>
          <div
            className="text-muted-foreground mt-0.5 truncate text-xs"
            title={automation.timeZone}
          >
            {automation.timeZone}
          </div>
        </div>
      );
    },
  },
  {
    id: "status",
    accessorKey: "pausedAt",
    header: "Status",
    cell: ({ row: { original: automation } }) => {
      if (automation.deletedAt) return <Badge text="Deleted" color="filled" />;
      if (automation.pausedAt) return <Badge text="Paused" color="warning" />;
      return "Active";
    },
  },
  {
    accessorKey: "runCount7d",
    header: "Runs (7d)",
    size: 100,
  },
  {
    accessorKey: "runCount30d",
    header: "Runs (30d)",
    size: 110,
  },
  {
    id: "latestRun",
    accessorKey: "runs",
    header: "Latest run",
    cell: ({ row }) => {
      const latest = row.original.runs[0];
      return latest ? <HaloRunStatus status={latest.status} /> : "—";
    },
  },
];

type HaloAutomationTableProps = {
  data: TableCardProps<HaloAutomation>["data"];
  isActionPending: boolean;
  toolbarActions: TableCardProps<HaloAutomation>["toolbarActions"];
  getDetailHref: (id: string) => string;
  onDelete: (id: string) => void;
  onAction: (
    id: string,
    action: Extract<
      RouterInputs["inAppAgent"]["automations"]["lifecycle"]["action"],
      "pause" | "resume" | "runNow" | "cancel"
    >,
  ) => void;
};

function buildAutomationActions(
  automation: HaloAutomation,
  {
    isActionPending,
    onDelete,
    onAction,
  }: Pick<
    HaloAutomationTableProps,
    "isActionPending" | "onDelete" | "onAction"
  >,
): ReturnType<NonNullable<TableCardProps<HaloAutomation>["actions"]>> {
  const disabled = isActionPending
    ? { reason: "An action is in progress" }
    : undefined;
  return [
    {
      id: "schedule",
      type: "item",
      title: automation.pausedAt ? "Resume" : "Pause",
      disabled,
      onClick: () => {
        onAction(automation.id, automation.pausedAt ? "resume" : "pause");
      },
    },
    {
      id: "run",
      type: "item",
      title: "Run now",
      disabled,
      onClick: () => {
        onAction(automation.id, "runNow");
      },
    },
    {
      id: "cancel",
      type: "item",
      title: "Cancel run",
      disabled,
      onClick: () => {
        onAction(automation.id, "cancel");
      },
    },
    {
      id: "delete",
      type: "item",
      title: "Delete",
      variant: "destructive",
      disabled,
      onClick: () => {
        onDelete(automation.id);
      },
    },
  ];
}

export function HaloAutomationTable(props: HaloAutomationTableProps) {
  const { data, getDetailHref } = props;
  const columns = useMemo(() => buildColumns(getDetailHref), [getDetailHref]);
  return (
    <TableCard
      toolbarActions={props.toolbarActions}
      tableName="Halo automations"
      columns={columns}
      data={data}
      noResultsMessage="No Halo automations yet"
      actions={(automation) =>
        automation.deletedAt ? [] : buildAutomationActions(automation, props)
      }
    />
  );
}
