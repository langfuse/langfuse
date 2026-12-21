import type { SelectionBarProps } from "@/src/components/design-system/SelectionBar/SelectionBar";
import { Pencil, Trash2 } from "@langfuse/icons";

import type { PaginationBarProps } from "@/src/components/design-system/PaginationBar/PaginationBar";
import type { AsyncTableData } from "@/src/components/design-system/table/Table";
import { createBadgeListTableColumn } from "@/src/components/design-system/table/columns/createBadgeListTableColumn";
import { createNumberTableColumn } from "@/src/components/design-system/table/columns/createNumberTableColumn";
import { createTextTableColumn } from "@/src/components/design-system/table/columns/createTextTableColumn";
import { TableCard } from "@/src/components/TableCard/TableCard";
import type { LangfuseColumnDef } from "@/src/components/table/types";
import {
  GATEWAY_RATE_LIMIT_CALLER_SCOPE_LABELS,
  GATEWAY_RATE_LIMIT_MODEL_SCOPE_LABELS,
} from "@/src/features/ai-gateway/constants/gatewayRateLimits";
import { createGatewayAppliesToColumn } from "@/src/features/ai-gateway/fns/createGatewayAppliesToColumn";
import { createGatewayTableRowClickHandler } from "@/src/features/ai-gateway/fns/createGatewayTableRowClickHandler";
import type { GatewayRateLimitRow } from "@/src/features/ai-gateway/types/gatewayRateLimit";

export type GatewayRateLimitsTableProps = {
  data: AsyncTableData<GatewayRateLimitRow[]>;
  selectColumn: LangfuseColumnDef<GatewayRateLimitRow>;
  search: { value: string; onChange: (value: string) => void };
  pagination: PaginationBarProps;
  onEditRateLimit: (rateLimit: GatewayRateLimitRow) => void;
  onDeleteRateLimit: (rateLimit: GatewayRateLimitRow) => void;
  selectionBar?: SelectionBarProps | null;
};

type RateLimitBadge = {
  key: string;
  value: string;
};

const nameColumn = createTextTableColumn<GatewayRateLimitRow>({
  accessorFn: (row) => row.name,
  id: "name",
  header: "Rule",
  size: 220,
  minSize: 150,
  sensitive: true,
  enableResizing: false,
});

const limitColumn = createNumberTableColumn<GatewayRateLimitRow>({
  accessorFn: (row) => row.requestsPerMinute,
  id: "limit",
  header: "Limit",
  size: 150,
  minSize: 120,
  enableResizing: false,
  formatter: (rpm) => `${rpm.toLocaleString("en-US")} req/min`,
});

const countedForColumn = createBadgeListTableColumn<
  GatewayRateLimitRow,
  RateLimitBadge
>({
  accessorFn: (row) => [
    {
      key: `caller:${row.callerScope}`,
      value: GATEWAY_RATE_LIMIT_CALLER_SCOPE_LABELS[row.callerScope],
    },
    {
      key: `model:${row.modelScope}`,
      value: GATEWAY_RATE_LIMIT_MODEL_SCOPE_LABELS[row.modelScope],
    },
  ],
  id: "countedFor",
  header: "Counted for",
  size: 260,
  minSize: 200,
  enableResizing: false,
  getBadge: (item) => ({
    key: item.key,
    value: item.value,
    variant: "secondary",
  }),
});

const modelsColumn = createBadgeListTableColumn<
  GatewayRateLimitRow,
  RateLimitBadge
>({
  accessorFn: toModelBadges,
  id: "models",
  header: "Models",
  size: 260,
  minSize: 180,
  sensitive: true,
  enableResizing: false,
  getBadge: (item) => ({
    key: item.key,
    value: item.value,
    variant: "secondary",
  }),
});

const appliesToColumn = createGatewayAppliesToColumn<GatewayRateLimitRow>({
  size: 260,
  showUnassignedWhenEmpty: true,
});

export function GatewayRateLimitsTable({
  data,
  selectColumn,
  search,
  pagination,
  onEditRateLimit,
  onDeleteRateLimit,
  selectionBar,
}: GatewayRateLimitsTableProps) {
  const isFiltered = search.value.trim().length > 0;
  const handleRowClick = createGatewayTableRowClickHandler(onEditRateLimit);

  const getRowActions = (row: GatewayRateLimitRow) => [
    {
      id: "edit",
      type: "item" as const,
      title: "Edit rate limit",
      icon: Pencil,
      onClick: () => onEditRateLimit(row),
    },
    {
      id: "delete",
      type: "item" as const,
      title: "Delete rate limit",
      icon: Trash2,
      variant: "destructive" as const,
      onClick: () => onDeleteRateLimit(row),
    },
  ];

  return (
    <TableCard
      selectionBar={selectionBar}
      tableName="gateway-rate-limits"
      height="fill"
      columns={[
        selectColumn,
        nameColumn,
        limitColumn,
        countedForColumn,
        modelsColumn,
        appliesToColumn,
      ]}
      data={data}
      actions={getRowActions}
      onRowClick={handleRowClick}
      search={{
        ...search,
        placeholder: "Search rate limits",
      }}
      pagination={pagination}
      noResultsMessage={
        isFiltered
          ? "No rate limits match your search."
          : "No rate limits configured. Add a rate limit to cap requests per minute for callers."
      }
    />
  );
}

function toModelBadges(row: GatewayRateLimitRow): RateLimitBadge[] {
  const patterns = row.modelPatterns;
  if (patterns.length === 0 || (patterns.length === 1 && patterns[0] === "*")) {
    return [{ key: "all", value: "All models" }];
  }
  return patterns.map((pattern) => ({
    key: `pattern:${pattern}`,
    value: pattern === "*" ? "All models" : pattern,
  }));
}
