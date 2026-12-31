import { useMemo } from "react";
import type { SelectionBarProps } from "@/src/components/design-system/SelectionBar/SelectionBar";
import { Pencil, Trash2 } from "@langfuse/icons";

import type { PaginationBarProps } from "@/src/components/design-system/PaginationBar/PaginationBar";
import type { AsyncTableData } from "@/src/components/design-system/table/Table";
import { TableCard } from "@/src/components/TableCard/TableCard";
import type { LangfuseColumnDef } from "@/src/components/table/types";
import { createGatewayAppliesToColumn } from "@/src/features/ai-gateway/fns/createGatewayAppliesToColumn";
import { createGatewayPolicyNameColumn } from "@/src/features/ai-gateway/fns/createGatewayPolicyNameColumn";
import { createGatewayTableRowClickHandler } from "@/src/features/ai-gateway/fns/createGatewayTableRowClickHandler";
import type { GatewayTargetAssignment } from "@/src/features/ai-gateway/types/gatewayTargetAssignment";

type AccessPolicyRow = {
  id: string;
  name: string;
  assignments: GatewayTargetAssignment[];
};

export type GatewayAccessPoliciesTableProps<TRow extends AccessPolicyRow> = {
  tableName: string;
  data: AsyncTableData<TRow[]>;
  selectColumn: LangfuseColumnDef<TRow>;
  middleColumns: LangfuseColumnDef<TRow>[];
  emptySubject: string;
  search: { value: string; onChange: (value: string) => void };
  pagination: PaginationBarProps;
  onEditPolicy: (policy: TRow) => void;
  onDeletePolicy: (policy: TRow) => void;
  selectionBar?: SelectionBarProps | null;
};

/** Shared table shell for model and MCP access policy tables. */
export function GatewayAccessPoliciesTable<TRow extends AccessPolicyRow>({
  tableName,
  data,
  selectColumn,
  middleColumns,
  emptySubject,
  search,
  pagination,
  onEditPolicy,
  onDeletePolicy,
  selectionBar,
}: GatewayAccessPoliciesTableProps<TRow>) {
  const isFiltered = search.value.trim().length > 0;
  const handleRowClick = createGatewayTableRowClickHandler(onEditPolicy);

  const columns = useMemo(
    () => [
      selectColumn,
      createGatewayPolicyNameColumn<TRow>(),
      ...middleColumns,
      createGatewayAppliesToColumn<TRow>({
        size: 280,
        showUnassignedWhenEmpty: true,
      }),
    ],
    [selectColumn, middleColumns],
  );

  const getRowActions = (row: TRow) => [
    {
      id: "edit",
      type: "item" as const,
      title: "Edit policy",
      icon: Pencil,
      onClick: () => onEditPolicy(row),
    },
    {
      id: "delete",
      type: "item" as const,
      title: "Delete policy",
      icon: Trash2,
      variant: "destructive" as const,
      onClick: () => onDeletePolicy(row),
    },
  ];

  return (
    <TableCard
      selectionBar={selectionBar}
      tableName={tableName}
      height="fill"
      columns={columns}
      data={data}
      actions={getRowActions}
      onRowClick={handleRowClick}
      search={{ ...search, placeholder: "Search policies" }}
      pagination={pagination}
      noResultsMessage={
        isFiltered
          ? "No access policies match your search."
          : `No access policies configured. Callers cannot access any ${emptySubject} until you add a policy.`
      }
    />
  );
}
