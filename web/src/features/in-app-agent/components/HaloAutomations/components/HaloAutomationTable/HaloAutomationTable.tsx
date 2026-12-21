import Link from "next/link";
import { Pause, Play, Square, Trash2 } from "@langfuse/icons";
import { useMemo, useState } from "react";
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
    size: 280,
    cell: ({ row }) => (
      <Link
        className="ph-no-capture block truncate underline"
        title={row.original.name}
        href={getDetailHref(row.original.id)}
      >
        {row.original.name}
      </Link>
    ),
  },
  {
    id: "status",
    accessorKey: "pausedAt",
    header: "Status",
    size: 96,
    cell: ({ row: { original: automation } }) => {
      if (automation.deletedAt) {
        return <Badge text="Deleted" color="filled" />;
      }
      if (automation.pausedAt) {
        return <Badge text="Paused" color="warning" />;
      }
      return <Badge text="Active" color="success" />;
    },
  },
  {
    id: "schedule",
    accessorKey: "triggers",
    header: "Schedule",
    size: 280,
    cell: ({ row: { original: automation } }) => {
      const summaries = automation.triggers.map(
        (cron) => describeSchedule(cron) ?? cron,
      );
      return (
        <div className="ph-no-capture flex min-w-0 items-baseline gap-2 whitespace-nowrap">
          <div className="flex min-w-0 gap-2" title={summaries.join("; ")}>
            <span className="truncate" title={summaries.join("; ")}>
              {summaries[0]}
            </span>
            {summaries.length > 1 && (
              <span className="text-muted-foreground shrink-0">
                +{summaries.length - 1}
              </span>
            )}
          </div>
          <div
            className="text-muted-foreground min-w-0 truncate text-xs"
            title={automation.timeZone}
          >
            {automation.timeZone}
          </div>
        </div>
      );
    },
  },
  {
    id: "latestRun",
    accessorKey: "runs",
    header: "Latest run",
    size: 120,
    cell: ({ row }) => {
      const latest = row.original.runs[0];
      return latest ? <HaloRunStatus status={latest.status} /> : "—";
    },
  },
  {
    accessorKey: "runCount7d",
    header: "Runs (7d)",
    size: 96,
    cell: ({ row }) => (
      <span className="tabular-nums">{row.original.runCount7d}</span>
    ),
  },
  {
    accessorKey: "runCount30d",
    header: "Runs (30d)",
    size: 104,
    cell: ({ row }) => (
      <span className="tabular-nums">{row.original.runCount30d}</span>
    ),
  },
];

type HaloAutomationTableProps = {
  data: TableCardProps<HaloAutomation>["data"];
  canManage: boolean;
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
      icon: automation.pausedAt ? Play : Pause,
      disabled,
      onClick: () => {
        onAction(automation.id, automation.pausedAt ? "resume" : "pause");
      },
    },
    {
      id: "run",
      type: "item",
      title: "Run now",
      icon: Play,
      disabled,
      onClick: () => {
        onAction(automation.id, "runNow");
      },
    },
    {
      id: "cancel",
      type: "item",
      title: "Cancel run",
      icon: Square,
      disabled,
      onClick: () => {
        onAction(automation.id, "cancel");
      },
    },
    {
      id: "delete",
      type: "item",
      title: "Delete",
      icon: Trash2,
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
  const [search, setSearch] = useState("");
  const searchTerm = search.trim().toLowerCase();
  const filteredData =
    data.status === "success" && searchTerm
      ? {
          ...data,
          data: data.data.filter((automation) =>
            automation.name.toLowerCase().includes(searchTerm),
          ),
        }
      : data;
  const columns = useMemo(() => buildColumns(getDetailHref), [getDetailHref]);
  return (
    <TableCard
      enableColumnResizing={false}
      toolbarActions={props.toolbarActions}
      tableName="Halo automations"
      columns={columns}
      data={filteredData}
      search={{
        value: search,
        placeholder: "Search automations",
        onChange: setSearch,
      }}
      noResultsMessage={
        searchTerm ? "No matching automations" : "No Halo automations yet"
      }
      actions={
        props.canManage
          ? (automation) =>
              automation.deletedAt || !automation.isOwner
                ? []
                : buildAutomationActions(automation, {
                    isActionPending: props.isActionPending,
                    onDelete: props.onDelete,
                    onAction: props.onAction,
                  })
          : undefined
      }
    />
  );
}
