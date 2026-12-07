import { Pencil, Trash2 } from "@langfuse/icons";

import { Badge } from "@/src/components/design-system/Badge/Badge";
import type { PaginationBarProps } from "@/src/components/design-system/PaginationBar/PaginationBar";
import { SkeletonText } from "@/src/components/design-system/SkeletonText/SkeletonText";
import type { AsyncTableData } from "@/src/components/design-system/table/Table";
import { createBadgeListTableColumn } from "@/src/components/design-system/table/columns/createBadgeListTableColumn";
import { createTableColumn } from "@/src/components/design-system/table/columns/utils/createTableColumn";
import {
  TableCard,
  type TableCardProps,
} from "@/src/components/TableCard/TableCard";
import type { LangfuseColumnDef } from "@/src/components/table/types";
import { GATEWAY_REASONING_LEVEL_LABELS } from "@/src/features/ai-gateway/constants/gatewayModelAccessPolicies";
import { createGatewayAppliesToColumn } from "@/src/features/ai-gateway/fns/createGatewayAppliesToColumn";
import type { GatewayModelAccessPolicyRow } from "@/src/features/ai-gateway/types/gatewayModelAccessPolicy";

export type GatewayModelAccessPoliciesTableProps = {
  data: AsyncTableData<GatewayModelAccessPolicyRow[]>;
  selectColumn: LangfuseColumnDef<GatewayModelAccessPolicyRow>;
  multiSelect?: TableCardProps<GatewayModelAccessPolicyRow>["multiSelect"];
  search: { value: string; onChange: (value: string) => void };
  pagination: PaginationBarProps;
  onRowClick?: (row: GatewayModelAccessPolicyRow) => void;
  onEditPolicy: (policy: GatewayModelAccessPolicyRow) => void;
  onDeletePolicy: (policy: GatewayModelAccessPolicyRow) => void;
};

type PolicyModelBadge = {
  key: string;
  value: string;
};

const policyNameColumn = createTableColumn<GatewayModelAccessPolicyRow, string>(
  {
    accessorFn: (row) => row.name,
    id: "name",
    header: "Policy",
    size: 240,
    minSize: 160,
    enableResizing: false,
    loadingCell: <SkeletonText length={16} />,
    renderCell: (_name, { row }) => {
      const isDefaultPolicy = row.original.assignments.some(
        (assignment) => assignment.scope === "ORGANIZATION",
      );
      const showDefaultBadge =
        isDefaultPolicy && row.original.name.trim().toLowerCase() !== "default";
      return (
        <span className="ph-no-capture flex min-w-0 items-center gap-2">
          <span className="block truncate" title={row.original.name}>
            {row.original.name}
          </span>
          {showDefaultBadge ? (
            <Badge color="outline" size="sm" text="Default" />
          ) : null}
        </span>
      );
    },
  },
);

function toPolicyModelBadges(
  row: GatewayModelAccessPolicyRow,
): PolicyModelBadge[] {
  const { allowedModels: patterns, onlyPricedModels } = row;
  if (patterns.length === 0) {
    return [{ key: "none", value: "No models" }];
  }
  if (patterns.length === 1 && patterns[0] === "*") {
    return [
      {
        key: "all",
        value: onlyPricedModels ? "All priced models" : "All models",
      },
    ];
  }
  return [
    ...patterns.map((pattern) => ({
      key: `pattern:${pattern}`,
      value: pattern === "*" ? "All models" : pattern,
    })),
    ...(onlyPricedModels ? [{ key: "priced-only", value: "Priced only" }] : []),
  ];
}

const modelsColumn = createBadgeListTableColumn<
  GatewayModelAccessPolicyRow,
  PolicyModelBadge
>({
  accessorFn: toPolicyModelBadges,
  id: "models",
  header: "Models",
  size: 340,
  minSize: 200,
  sensitive: true,
  enableResizing: false,
  getBadge: (item) => ({
    key: item.key,
    value: item.value,
    variant: "secondary",
  }),
});

function toPolicyRequestOptionBadges(
  row: GatewayModelAccessPolicyRow,
): PolicyModelBadge[] {
  return [
    ...(!row.allowFastMode
      ? [{ key: "no-fast-mode", value: "No fast mode" }]
      : []),
    ...(row.maxReasoningLevel !== null
      ? [
          {
            key: `max-reasoning:${row.maxReasoningLevel}`,
            value: `Reasoning ≤ ${GATEWAY_REASONING_LEVEL_LABELS[row.maxReasoningLevel]}`,
          },
        ]
      : []),
  ];
}

const requestOptionsColumn = createBadgeListTableColumn<
  GatewayModelAccessPolicyRow,
  PolicyModelBadge
>({
  accessorFn: toPolicyRequestOptionBadges,
  id: "requestOptions",
  header: "Request options",
  size: 220,
  minSize: 160,
  enableResizing: false,
  getBadge: (item) => ({
    key: item.key,
    value: item.value,
    variant: "secondary",
  }),
});

const appliesToColumn =
  createGatewayAppliesToColumn<GatewayModelAccessPolicyRow>({
    size: 280,
    showUnassignedWhenEmpty: true,
  });

export function GatewayModelAccessPoliciesTable({
  data,
  selectColumn,
  multiSelect,
  search,
  pagination,
  onRowClick,
  onEditPolicy,
  onDeletePolicy,
}: GatewayModelAccessPoliciesTableProps) {
  const isFiltered = search.value.trim().length > 0;

  const sizedSelectColumn: LangfuseColumnDef<GatewayModelAccessPolicyRow> = {
    ...selectColumn,
    size: 40,
    minSize: 40,
    maxSize: 40,
    enableResizing: false,
  };

  const getRowActions = (row: GatewayModelAccessPolicyRow) => [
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
      tableName="gateway-model-access-policies"
      height="fill"
      columns={[
        sizedSelectColumn,
        policyNameColumn,
        modelsColumn,
        requestOptionsColumn,
        appliesToColumn,
      ]}
      data={data}
      actions={getRowActions}
      onRowClick={onRowClick}
      search={{
        ...search,
        placeholder: "Search policies",
      }}
      pagination={pagination}
      multiSelect={multiSelect}
      noResultsMessage={
        isFiltered
          ? "No access policies match your search."
          : "No access policies configured. Callers cannot access any models until you add a policy."
      }
    />
  );
}
