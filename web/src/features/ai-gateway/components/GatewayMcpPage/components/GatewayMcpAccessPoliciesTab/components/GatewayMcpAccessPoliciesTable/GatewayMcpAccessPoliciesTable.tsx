import { Pencil, Trash2 } from "@langfuse/icons";

import { Badge } from "@/src/components/design-system/Badge/Badge";
import { CustomTooltip } from "@/src/components/design-system/CustomTooltip/CustomTooltip";
import { OverflowList } from "@/src/components/design-system/OverflowList/OverflowList";
import type { PaginationBarProps } from "@/src/components/design-system/PaginationBar/PaginationBar";
import type { AsyncTableData } from "@/src/components/design-system/table/Table";
import { createTextTableColumn } from "@/src/components/design-system/table/columns/createTextTableColumn";
import { createTableColumn } from "@/src/components/design-system/table/columns/utils/createTableColumn";
import { EmptyValue } from "@/src/components/design-system/table/components/EmptyValue/EmptyValue";
import {
  TableCard,
  type TableCardProps,
} from "@/src/components/TableCard/TableCard";
import type { LangfuseColumnDef } from "@/src/components/table/types";
import { createGatewayAppliesToColumn } from "@/src/features/ai-gateway/fns/createGatewayAppliesToColumn";
import { createGatewayPolicyNameColumn } from "@/src/features/ai-gateway/fns/createGatewayPolicyNameColumn";
import { isGatewayExcludePattern } from "@/src/features/ai-gateway/fns/gatewayPatterns/isGatewayExcludePattern";
import type { GatewayMcpAccessPolicyRow } from "@/src/features/ai-gateway/types/gatewayMcpAccessPolicy";

export type GatewayMcpAccessPoliciesTableProps = {
  data: AsyncTableData<GatewayMcpAccessPolicyRow[]>;
  selectColumn: LangfuseColumnDef<GatewayMcpAccessPolicyRow>;
  multiSelect?: TableCardProps<GatewayMcpAccessPolicyRow>["multiSelect"];
  search: { value: string; onChange: (value: string) => void };
  pagination: PaginationBarProps;
  onRowClick?: (row: GatewayMcpAccessPolicyRow) => void;
  onEditPolicy: (policy: GatewayMcpAccessPolicyRow) => void;
  onDeletePolicy: (policy: GatewayMcpAccessPolicyRow) => void;
};

type ToolPatternBadge = {
  key: string;
  value: string;
  color: "filled" | "error";
};

const policyNameColumn =
  createGatewayPolicyNameColumn<GatewayMcpAccessPolicyRow>();

const toolsColumn = createTableColumn<
  GatewayMcpAccessPolicyRow,
  ToolPatternBadge[]
>({
  accessorFn: toPolicyToolBadges,
  id: "tools",
  header: "Tools",
  size: 380,
  minSize: 220,
  enableResizing: false,
  loadingCell: <div className="bg-skeleton h-5 w-20 shrink-0 rounded-sm" />,
  renderCell: (badges) => {
    if (badges == null || badges.length === 0) return <EmptyValue />;
    return (
      <OverflowList
        additionalOverflowCount={0}
        spacing="compact"
        items={badges}
        getKey={(badge) => badge.key}
        renderItem={(badge, { getItemProps }) => (
          <span {...getItemProps()} className="ph-no-capture">
            <Badge
              color={badge.color}
              size="md"
              text={badge.value}
              title={badge.value}
            />
          </span>
        )}
        renderOverflow={({ hiddenItems, overflowItemCount }) => (
          <CustomTooltip
            content={
              <div className="ph-no-capture flex flex-wrap gap-1">
                {hiddenItems.map((badge) => (
                  <span key={badge.key}>
                    <Badge
                      color={badge.color}
                      size="md"
                      text={badge.value}
                      title={badge.value}
                    />
                  </span>
                ))}
              </div>
            }
          >
            {({ getTriggerProps }) => (
              <span {...getTriggerProps()} className="inline-flex" tabIndex={0}>
                <Badge
                  color="filled"
                  size="md"
                  text={`+${overflowItemCount}`}
                />
              </span>
            )}
          </CustomTooltip>
        )}
      />
    );
  },
});

const optionsColumn = createTextTableColumn<GatewayMcpAccessPolicyRow>({
  accessorFn: (row) => (row.readOnlyOnly ? "Read-only tools" : null),
  id: "options",
  header: "Options",
  size: 180,
  minSize: 140,
  enableResizing: false,
});

const appliesToColumn = createGatewayAppliesToColumn<GatewayMcpAccessPolicyRow>(
  {
    size: 280,
    showUnassignedWhenEmpty: true,
  },
);

export function GatewayMcpAccessPoliciesTable({
  data,
  selectColumn,
  multiSelect,
  search,
  pagination,
  onRowClick,
  onEditPolicy,
  onDeletePolicy,
}: GatewayMcpAccessPoliciesTableProps) {
  const isFiltered = search.value.trim().length > 0;

  const getRowActions = (row: GatewayMcpAccessPolicyRow) => [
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
      tableName="gateway-mcp-access-policies"
      height="fill"
      columns={[
        selectColumn,
        policyNameColumn,
        toolsColumn,
        optionsColumn,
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
          : "No access policies configured. Callers cannot access any MCP tools until you add a policy."
      }
    />
  );
}

function toPolicyToolBadges(
  row: GatewayMcpAccessPolicyRow,
): ToolPatternBadge[] {
  const { patterns } = row;
  if (patterns.length === 0) {
    return [{ key: "none", value: "No tools", color: "filled" }];
  }
  if (patterns.length === 1 && patterns[0] === "*") {
    return [{ key: "all", value: "All tools", color: "filled" }];
  }
  return patterns.map((pattern) => ({
    key: `pattern:${pattern}`,
    value: pattern === "*" ? "All tools" : pattern,
    color: isGatewayExcludePattern(pattern) ? "error" : "filled",
  }));
}
