import { Pencil, Trash2 } from "@langfuse/icons";

import type { PaginationBarProps } from "@/src/components/design-system/PaginationBar/PaginationBar";
import { SkeletonText } from "@/src/components/design-system/SkeletonText/SkeletonText";
import type { AsyncTableData } from "@/src/components/design-system/table/Table";
import { createTableColumn } from "@/src/components/design-system/table/columns/utils/createTableColumn";
import { TableCard } from "@/src/components/TableCard/TableCard";
import { CopyModelIdButton } from "@/src/features/ai-gateway/components/GatewayConnectionModelsPage/components/CopyModelIdButton/CopyModelIdButton";
import { GATEWAY_VIRTUAL_MODEL_NAMESPACE } from "@/src/features/ai-gateway/constants/gatewayVirtualModels";
import type {
  GatewayVirtualModelRow,
  GatewayVirtualModelStepSummary,
} from "@/src/features/ai-gateway/types/gatewayVirtualModel";

import { GatewayVirtualModelsEmptyState } from "./components/GatewayVirtualModelsEmptyState/GatewayVirtualModelsEmptyState";

export type GatewayVirtualModelsTableProps = {
  data: AsyncTableData<GatewayVirtualModelRow[]>;
  search: { value: string; onChange: (value: string) => void };
  pagination: PaginationBarProps;
  onCreateVirtualModel: () => void;
  onEditVirtualModel: (virtualModel: GatewayVirtualModelRow) => void;
  onDeleteVirtualModel: (virtualModel: GatewayVirtualModelRow) => void;
};

function formatStepSummary(step: GatewayVirtualModelStepSummary): string {
  if (step.targets.length === 1) {
    return step.targets[0]!.model;
  }
  return step.targets
    .map((target) => `${target.model} (${target.weight}%)`)
    .join(" / ");
}

const modelColumn = createTableColumn<GatewayVirtualModelRow, string>({
  accessorFn: (row) => row.fullSlug,
  id: "fullSlug",
  header: "Model",
  size: 260,
  minSize: 180,
  enableResizing: false,
  loadingCell: <SkeletonText length={20} />,
  renderCell: (fullSlug, { row }) => (
    <div className="ph-no-capture flex min-w-0 items-center gap-1.5">
      <span
        className="block truncate font-mono text-xs font-bold"
        title={fullSlug ?? undefined}
      >
        {fullSlug ?? ""}
      </span>
      <span
        onClick={(event) => event.stopPropagation()}
        onKeyDown={(event) => event.stopPropagation()}
      >
        <CopyModelIdButton
          connectionName={GATEWAY_VIRTUAL_MODEL_NAMESPACE}
          modelId={row.original.slug}
        />
      </span>
    </div>
  ),
});

const routingColumn = createTableColumn<
  GatewayVirtualModelRow,
  GatewayVirtualModelStepSummary[]
>({
  accessorFn: (row) => row.steps,
  id: "routing",
  header: "Routing",
  size: 460,
  minSize: 240,
  enableResizing: false,
  loadingCell: <SkeletonText length={36} />,
  renderCell: (steps) => {
    const summary = (steps ?? []).map(formatStepSummary).join(" → ");
    return (
      <span
        className="ph-no-capture text-muted-foreground block truncate text-xs"
        title={summary}
      >
        {summary}
      </span>
    );
  },
});

const stepsCountColumn = createTableColumn<GatewayVirtualModelRow, number>({
  accessorFn: (row) => row.steps.length,
  id: "stepsCount",
  header: "Steps",
  size: 110,
  minSize: 90,
  enableResizing: false,
  loadingCell: <SkeletonText length={8} />,
  renderCell: (count) => (
    <span className="text-muted-foreground text-xs tabular-nums">
      {count === 1 ? "1 step" : `${count} steps`}
    </span>
  ),
});

export function GatewayVirtualModelsTable({
  data,
  search,
  pagination,
  onCreateVirtualModel,
  onEditVirtualModel,
  onDeleteVirtualModel,
}: GatewayVirtualModelsTableProps) {
  const isFiltered = search.value.trim().length > 0;
  const hasNoVirtualModels =
    !isFiltered && data.status === "success" && data.data.length === 0;

  const getRowActions = (row: GatewayVirtualModelRow) => [
    {
      id: "edit",
      type: "item" as const,
      title: "Edit virtual model",
      icon: Pencil,
      onClick: () => onEditVirtualModel(row),
    },
    {
      id: "delete",
      type: "item" as const,
      title: "Delete virtual model",
      icon: Trash2,
      variant: "destructive" as const,
      onClick: () => onDeleteVirtualModel(row),
    },
  ];

  return (
    <TableCard
      tableName="gateway-virtual-models"
      height="fill"
      columns={[modelColumn, routingColumn, stepsCountColumn]}
      data={data}
      actions={getRowActions}
      onRowClick={onEditVirtualModel}
      search={{
        ...search,
        placeholder: "Search virtual models",
      }}
      pagination={pagination}
      noResultsMessage={
        isFiltered
          ? "No virtual models match your search."
          : "No virtual models yet."
      }
      emptyState={
        hasNoVirtualModels ? (
          <GatewayVirtualModelsEmptyState
            onCreateVirtualModel={onCreateVirtualModel}
          />
        ) : undefined
      }
    />
  );
}
