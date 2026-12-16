import type { PaginationBarProps } from "@/src/components/design-system/PaginationBar/PaginationBar";
import type { AsyncTableData } from "@/src/components/design-system/table/Table";
import { createBadgeListTableColumn } from "@/src/components/design-system/table/columns/createBadgeListTableColumn";
import type { TableCardProps } from "@/src/components/TableCard/TableCard";
import type { LangfuseColumnDef } from "@/src/components/table/types";
import { GatewayAccessPoliciesTable } from "@/src/features/ai-gateway/components/GatewayAccessPoliciesTable/GatewayAccessPoliciesTable";
import { GATEWAY_REASONING_LEVEL_LABELS } from "@/src/features/ai-gateway/constants/gatewayModelAccessPolicies";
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

const MODEL_MIDDLE_COLUMNS: LangfuseColumnDef<GatewayModelAccessPolicyRow>[] = [
  modelsColumn,
  requestOptionsColumn,
];

export function GatewayModelAccessPoliciesTable(
  props: GatewayModelAccessPoliciesTableProps,
) {
  return (
    <GatewayAccessPoliciesTable
      tableName="gateway-model-access-policies"
      middleColumns={MODEL_MIDDLE_COLUMNS}
      emptySubject="models"
      {...props}
    />
  );
}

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
