import { Pencil, Trash2 } from "@langfuse/icons";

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
import {
  GATEWAY_RATE_LIMIT_CALLER_SCOPE_LABELS,
  GATEWAY_RATE_LIMIT_MODEL_SCOPE_LABELS,
} from "@/src/features/ai-gateway/constants/gatewayRateLimits";
import { createGatewayAppliesToColumn } from "@/src/features/ai-gateway/fns/createGatewayAppliesToColumn";
import type { GatewayRateLimitRow } from "@/src/features/ai-gateway/types/gatewayRateLimit";

export type GatewayRateLimitsTableProps = {
  data: AsyncTableData<GatewayRateLimitRow[]>;
  selectColumn: LangfuseColumnDef<GatewayRateLimitRow>;
  multiSelect?: TableCardProps<GatewayRateLimitRow>["multiSelect"];
  search: { value: string; onChange: (value: string) => void };
  pagination: PaginationBarProps;
  onRowClick?: (row: GatewayRateLimitRow) => void;
  onEditRateLimit: (rateLimit: GatewayRateLimitRow) => void;
  onDeleteRateLimit: (rateLimit: GatewayRateLimitRow) => void;
};

type RateLimitBadge = {
  key: string;
  value: string;
};

const nameColumn = createTableColumn<GatewayRateLimitRow, string>({
  accessorFn: (row) => row.name,
  id: "name",
  header: "Rule",
  size: 220,
  minSize: 150,
  enableResizing: false,
  loadingCell: <SkeletonText length={16} />,
  renderCell: (_name, { row }) => (
    <span className="ph-no-capture block truncate" title={row.original.name}>
      {row.original.name}
    </span>
  ),
});

const limitColumn = createTableColumn<GatewayRateLimitRow, number>({
  accessorFn: (row) => row.requestsPerMinute,
  id: "limit",
  header: "Limit",
  size: 150,
  minSize: 120,
  enableResizing: false,
  loadingCell: <SkeletonText length={10} />,
  renderCell: (_rpm, { row }) => (
    <span className="tabular-nums">
      {row.original.requestsPerMinute.toLocaleString("en-US")} req/min
    </span>
  ),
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
  multiSelect,
  search,
  pagination,
  onRowClick,
  onEditRateLimit,
  onDeleteRateLimit,
}: GatewayRateLimitsTableProps) {
  const isFiltered = search.value.trim().length > 0;

  const sizedSelectColumn: LangfuseColumnDef<GatewayRateLimitRow> = {
    ...selectColumn,
    size: 40,
    minSize: 40,
    maxSize: 40,
    enableResizing: false,
  };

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
      tableName="gateway-rate-limits"
      height="fill"
      columns={[
        sizedSelectColumn,
        nameColumn,
        limitColumn,
        countedForColumn,
        modelsColumn,
        appliesToColumn,
      ]}
      data={data}
      actions={getRowActions}
      onRowClick={onRowClick}
      search={{
        ...search,
        placeholder: "Search rate limits",
      }}
      pagination={pagination}
      multiSelect={multiSelect}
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
  if (patterns.length === 0) {
    return [{ key: "all", value: "All models" }];
  }
  if (patterns.length === 1 && patterns[0] === "*") {
    return [{ key: "all", value: "All models" }];
  }
  return patterns.map((pattern) => ({
    key: `pattern:${pattern}`,
    value: pattern === "*" ? "All models" : pattern,
  }));
}
