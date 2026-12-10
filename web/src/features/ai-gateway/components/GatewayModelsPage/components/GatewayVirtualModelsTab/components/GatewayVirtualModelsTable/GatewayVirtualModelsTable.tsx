import { Pencil, Trash2 } from "@langfuse/icons";

import type { PaginationBarProps } from "@/src/components/design-system/PaginationBar/PaginationBar";
import type { AsyncTableData } from "@/src/components/design-system/table/Table";
import { createCopyableIdTableColumn } from "@/src/components/design-system/table/columns/createCopyableIdTableColumn";
import { createNumberTableColumn } from "@/src/components/design-system/table/columns/createNumberTableColumn";
import { createTextTableColumn } from "@/src/components/design-system/table/columns/createTextTableColumn";
import { TableCard } from "@/src/components/TableCard/TableCard";
import { formatVirtualModelRoutingSummary } from "@/src/features/ai-gateway/fns/virtualModels/formatVirtualModelRoutingSummary";
import type { GatewayVirtualModelRow } from "@/src/features/ai-gateway/types/gatewayVirtualModel";

import { GatewayVirtualModelsEmptyState } from "./components/GatewayVirtualModelsEmptyState/GatewayVirtualModelsEmptyState";

export type GatewayVirtualModelsTableProps = {
  data: AsyncTableData<GatewayVirtualModelRow[]>;
  search: { value: string; onChange: (value: string) => void };
  pagination: PaginationBarProps;
  onCreateVirtualModel: () => void;
  onEditVirtualModel: (virtualModel: GatewayVirtualModelRow) => void;
  onDeleteVirtualModel: (virtualModel: GatewayVirtualModelRow) => void;
};

const modelColumn = createCopyableIdTableColumn<GatewayVirtualModelRow>({
  accessorKey: "fullSlug",
  header: "Model",
  size: 260,
  minSize: 180,
  enableResizing: false,
  sensitive: true,
  copyLabel: "Copy model ID",
});

const routingColumn = createTextTableColumn<GatewayVirtualModelRow>({
  accessorFn: (row) => formatVirtualModelRoutingSummary(row.steps),
  id: "routing",
  header: "Routing",
  size: 460,
  minSize: 240,
  enableResizing: false,
  sensitive: true,
});

const stepsCountColumn = createNumberTableColumn<GatewayVirtualModelRow>({
  accessorFn: (row) => row.steps.length,
  id: "stepsCount",
  header: "Steps",
  size: 110,
  minSize: 90,
  enableResizing: false,
  formatter: (count) => (count === 1 ? "1 step" : `${count} steps`),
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
