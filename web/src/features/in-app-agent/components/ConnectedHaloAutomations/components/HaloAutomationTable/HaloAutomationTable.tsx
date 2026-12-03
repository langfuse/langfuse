import Link from "next/link";
import { useMemo } from "react";
import { type ColumnDef } from "@tanstack/react-table";
import { Badge } from "@/src/components/design-system/Badge/Badge";
import { Table } from "@/src/components/design-system/table/Table";
import { type RouterInputs } from "@/src/utils/api";
import { HaloRunStatus } from "../HaloRunStatus/HaloRunStatus";
import { type HaloAutomation } from "../../types";

const buildColumns = (
  getDetailHref: HaloAutomationTableProps["getDetailHref"],
): ColumnDef<HaloAutomation>[] => [
  {
    accessorKey: "instruction",
    header: "Instruction",
    size: 300,
    cell: ({ row }) => (
      <Link
        className="ph-no-capture truncate underline"
        title={row.original.instruction}
        href={getDetailHref(row.original.id)}
      >
        {row.original.instruction}
      </Link>
    ),
  },
  {
    id: "schedule",
    header: "Schedule",
    size: 260,
    cell: ({ row: { original: automation } }) => (
      <div className="flex flex-wrap items-center gap-1.5">
        <span className="ph-no-capture">
          {automation.cron} · {automation.timeZone}
        </span>
        {automation.pausedAt && <Badge text="Paused" color="warning" />}
      </div>
    ),
  },
  {
    id: "latestRun",
    header: "Latest run",
    cell: ({ row }) => {
      const latest = row.original.runs[0];
      return latest ? <HaloRunStatus status={latest.status} /> : "—";
    },
  },
];

type HaloAutomationTableProps = {
  data: React.ComponentProps<typeof Table<HaloAutomation>>["data"];
  view: RouterInputs["inAppAgent"]["automations"]["list"]["view"];
  isActionPending: boolean;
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
): ReturnType<
  NonNullable<React.ComponentProps<typeof Table<HaloAutomation>>["actions"]>
> {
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
  const { data, view, getDetailHref } = props;
  const columns = useMemo(() => buildColumns(getDetailHref), [getDetailHref]);
  return (
    <Table
      tableName="Halo automations"
      columns={columns}
      data={data}
      noResultsMessage={
        view === "current"
          ? "No Halo automations yet"
          : "No deleted Halo automations"
      }
      actions={
        view === "current"
          ? (automation) => buildAutomationActions(automation, props)
          : undefined
      }
    />
  );
}
