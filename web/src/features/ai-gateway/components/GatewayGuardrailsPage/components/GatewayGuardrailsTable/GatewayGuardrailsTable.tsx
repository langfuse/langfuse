import type { SelectionBarProps } from "@/src/components/design-system/SelectionBar/SelectionBar";
import { ArrowUpRight, Pencil, Trash2 } from "@langfuse/icons";

import { TableCard } from "@/src/components/TableCard/TableCard";
import type { PaginationBarProps } from "@/src/components/design-system/PaginationBar/PaginationBar";
import { createLinkTableColumn } from "@/src/components/design-system/table/columns/createLinkTableColumn";
import { createTextTableColumn } from "@/src/components/design-system/table/columns/createTextTableColumn";
import { createTableColumn } from "@/src/components/design-system/table/columns/utils/createTableColumn";
import type { TableProps } from "@/src/components/design-system/table/Table";
import type { LangfuseColumnDef } from "@/src/components/table/types";
import {
  GATEWAY_GUARDRAIL_ACTION_DESCRIPTIONS,
  GATEWAY_GUARDRAIL_ACTION_LABELS,
  GATEWAY_GUARDRAIL_FLAGGED_DATE_RANGE,
} from "@/src/features/ai-gateway/constants/gatewayGuardrails";
import { createGatewayAppliesToColumn } from "@/src/features/ai-gateway/fns/createGatewayAppliesToColumn";
import { createGatewayTableRowClickHandler } from "@/src/features/ai-gateway/fns/createGatewayTableRowClickHandler";
import { formatGuardrailTargetsDescription } from "@/src/features/ai-gateway/fns/formatGuardrailTargetsDescription";
import { formatGuardrailTargetsLabel } from "@/src/features/ai-gateway/fns/formatGuardrailTargetsLabel";
import {
  buildGatewayTracesHref,
  type GatewayTracesTarget,
} from "@/src/features/ai-gateway/fns/gatewayUrls/buildGatewayTracesHref";
import {
  GATEWAY_GUARDRAIL_TEMPLATES,
  resolveGuardrailTemplate,
} from "@/src/features/ai-gateway/constants/gatewayGuardrailTemplates";
import type { GatewayGuardrailRow } from "@/src/features/ai-gateway/types/gatewayGuardrailRow";
import { formatNumber } from "@/src/fns/formatting/formatNumber.pure";

export type GatewayGuardrailsTableProps = Pick<
  TableProps<GatewayGuardrailRow>,
  "data"
> & {
  canManage: boolean;
  /** Configured ingestion project the user can open; renders plain counts when absent. */
  ingestionProjectId?: string | null;
  /** Tracing route supporting observation metadata filters for the viewer's read path. */
  tracesTarget?: GatewayTracesTarget;
  pagination: PaginationBarProps;
  search: { value: string; onChange: (value: string) => void };
  selectionBar?: SelectionBarProps | null;
  selectColumn: LangfuseColumnDef<GatewayGuardrailRow>;
  onEditGuardrail: (row: GatewayGuardrailRow) => void;
  onDeleteGuardrail: (row: GatewayGuardrailRow) => void;
};

const guardrailCellSkeleton = (
  <div className="flex items-center gap-2.5">
    <div className="bg-skeleton size-6 shrink-0 rounded-md" />
    <div className="bg-skeleton h-3.5 w-32 rounded-md" />
  </div>
);

const guardrailColumn = createTableColumn<
  GatewayGuardrailRow,
  GatewayGuardrailRow["name"]
>({
  accessorFn: (row) => row.name,
  id: "guardrail",
  header: "Guardrail",
  size: 280,
  enableResizing: false,
  loadingCell: guardrailCellSkeleton,
  renderCell: (_name, { row }) => (
    <div className="ph-no-capture flex min-w-0 items-center gap-2.5">
      <span className="bg-muted text-foreground flex size-6 shrink-0 items-center justify-center rounded-md border font-mono text-[11px] font-bold">
        {getGuardrailBadge(row.original)}
      </span>
      <span
        className="text-foreground truncate text-sm font-bold"
        title={row.original.name}
      >
        {row.original.name}
      </span>
    </div>
  ),
});

const runsOnColumn = createTextTableColumn<GatewayGuardrailRow>({
  accessorFn: (row) => formatGuardrailTargetsLabel(row.targets),
  id: "runsOn",
  header: "Runs on",
  tooltip: (context) =>
    formatGuardrailTargetsDescription(context.row.original.targets),
  size: 180,
  hideBelowMd: true,
  enableResizing: false,
});

const onMatchColumn = createTextTableColumn<GatewayGuardrailRow>({
  accessorFn: (row) => GATEWAY_GUARDRAIL_ACTION_LABELS[row.action],
  id: "onMatch",
  header: "On match",
  tooltip: (context) =>
    GATEWAY_GUARDRAIL_ACTION_DESCRIPTIONS[context.row.original.action],
  size: 120,
  enableResizing: false,
});

const appliesToColumn = createGatewayAppliesToColumn<GatewayGuardrailRow>({
  size: 260,
});

const STATIC_DATA_COLUMNS: LangfuseColumnDef<GatewayGuardrailRow>[] = [
  guardrailColumn,
  runsOnColumn,
  onMatchColumn,
  appliesToColumn,
];

export function GatewayGuardrailsTable({
  canManage,
  ingestionProjectId,
  tracesTarget,
  data,
  pagination,
  search,
  selectColumn,
  selectionBar,
  onEditGuardrail,
  onDeleteGuardrail,
}: GatewayGuardrailsTableProps) {
  const isFiltered = search.value.trim().length > 0;
  const handleRowClick = canManage
    ? createGatewayTableRowClickHandler(onEditGuardrail)
    : undefined;

  return (
    <TableCard
      selectionBar={selectionBar}
      tableName="gateway-guardrails"
      height="fill"
      columns={[
        selectColumn,
        ...STATIC_DATA_COLUMNS,
        createFlaggedColumn({ ingestionProjectId, tracesTarget }),
      ]}
      data={data}
      onRowClick={handleRowClick}
      actions={
        canManage
          ? (row) => [
              {
                id: "editGuardrail",
                type: "item",
                title: "Edit guardrail",
                icon: Pencil,
                onClick: () => onEditGuardrail(row),
              },
              {
                id: "deleteGuardrail",
                type: "item",
                title: "Delete guardrail",
                icon: Trash2,
                variant: "destructive",
                onClick: () => onDeleteGuardrail(row),
              },
            ]
          : undefined
      }
      pagination={pagination}
      search={{ ...search, placeholder: "Search guardrails" }}
      noResultsMessage={
        isFiltered
          ? "No guardrails match your search."
          : "No guardrails configured yet."
      }
    />
  );
}

function createFlaggedColumn({
  ingestionProjectId,
  tracesTarget,
}: {
  ingestionProjectId?: string | null;
  tracesTarget?: GatewayTracesTarget;
}) {
  return createLinkTableColumn<
    GatewayGuardrailRow,
    GatewayGuardrailRow["flaggedCount7d"]
  >({
    accessorFn: (row) => row.flaggedCount7d,
    id: "flagged7d",
    header: "Flagged 7d",
    size: 120,
    enableResizing: false,
    getCell: (count, { row }) => {
      if (count === null || count === undefined) return { type: "empty" };
      const formatted = formatNumber(count, {
        minimumFractionDigits: 0,
        maximumFractionDigits: 0,
      });
      if (count <= 0 || !ingestionProjectId) {
        return { type: "text", value: formatted };
      }
      return {
        type: "link",
        props: {
          path: buildGatewayTracesHref({
            projectId: ingestionProjectId,
            subject: "guardrail",
            subjectId: row.original.id,
            dateRange: GATEWAY_GUARDRAIL_FLAGGED_DATE_RANGE,
            target: tracesTarget,
          }),
          value: formatted,
          trailingIcon: ArrowUpRight,
          title: "View flagged traces (last 7 days)",
        },
      };
    },
  });
}

function getGuardrailBadge(row: GatewayGuardrailRow) {
  const { templateKind } = resolveGuardrailTemplate(row);
  const template = GATEWAY_GUARDRAIL_TEMPLATES.find(
    (candidate) => candidate.id === templateKind,
  );
  if (template?.external) {
    return <template.external.badgeIcon size="sm" aria-hidden />;
  }
  return template?.badge;
}
