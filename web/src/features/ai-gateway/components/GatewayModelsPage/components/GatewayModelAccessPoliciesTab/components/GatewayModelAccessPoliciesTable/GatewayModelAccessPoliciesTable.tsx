import { Globe, KeyRound, Pencil, Trash, User, Users } from "@langfuse/icons";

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
import type {
  GatewayModelAccessPolicyAssignment,
  GatewayModelAccessPolicyRow,
} from "@/src/features/ai-gateway/types/gatewayModelAccessPolicy";
import { assertUnreachable } from "@/src/utils/types";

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

const modelsColumn = createTableColumn<GatewayModelAccessPolicyRow, string[]>({
  accessorFn: (row) => row.allowedModels,
  id: "models",
  header: "Models",
  size: 340,
  minSize: 200,
  sensitive: true,
  enableResizing: false,
  loadingCell: <SkeletonText length={20} />,
  renderCell: (patterns, { row }) => (
    <PolicyModelsCell
      patterns={patterns ?? []}
      onlyPricedModels={row.original.onlyPricedModels}
    />
  ),
});

type PolicyTargetDisplay =
  | GatewayModelAccessPolicyAssignment
  | { id: "unassigned"; scope: "UNASSIGNED" };

const appliesToColumn = createBadgeListTableColumn<
  GatewayModelAccessPolicyRow,
  PolicyTargetDisplay
>({
  accessorFn: (row) =>
    row.assignments.length > 0
      ? row.assignments
      : [{ id: "unassigned", scope: "UNASSIGNED" }],
  id: "appliesTo",
  header: "Applies to",
  size: 280,
  sensitive: true,
  enableResizing: false,
  getBadge: (assignment) => {
    switch (assignment.scope) {
      case "UNASSIGNED":
        return {
          key: assignment.id,
          value: "Unassigned",
          variant: "secondary",
        };
      case "ORGANIZATION":
        return {
          key: assignment.id,
          value: assignment.label,
          icon: Globe,
          variant: "secondary",
        };
      case "GROUP":
        return {
          key: assignment.id,
          value: assignment.label ?? "Group",
          icon: Users,
          variant: "secondary",
        };
      case "USER":
        return {
          key: assignment.id,
          value: assignment.label ?? "User",
          icon: User,
          variant: "secondary",
        };
      case "API_KEY":
        return {
          key: assignment.id,
          value: assignment.label ?? "API key",
          icon: KeyRound,
          variant: "secondary",
        };
      default:
        return assertUnreachable(assignment);
    }
  },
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
    size: 32,
    minSize: 32,
    maxSize: 32,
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
      icon: Trash,
      variant: "destructive" as const,
      onClick: () => onDeletePolicy(row),
    },
  ];

  return (
    <TableCard
      tableName="gateway-model-access-policies"
      columns={[
        sizedSelectColumn,
        policyNameColumn,
        modelsColumn,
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

function PolicyModelsCell({
  patterns,
  onlyPricedModels,
}: {
  patterns: readonly string[];
  onlyPricedModels: boolean;
}) {
  if (patterns.length === 0) {
    return <span className="text-muted-foreground">No models</span>;
  }
  if (patterns.length === 1 && patterns[0] === "*") {
    return (
      <span className="text-muted-foreground">
        {onlyPricedModels ? "All priced models" : "All models"}
      </span>
    );
  }
  const [first, second, ...rest] = patterns;
  const formatPatternBadge = (pattern: string) =>
    pattern === "*" ? "All models" : pattern;
  return (
    <span className="ph-no-capture flex min-w-0 items-center gap-1">
      {first !== undefined ? (
        <Badge color="filled" size="md" text={formatPatternBadge(first)} />
      ) : null}
      {second !== undefined ? (
        <Badge color="filled" size="md" text={formatPatternBadge(second)} />
      ) : null}
      {rest.length > 0 ? (
        <Badge
          color="filled"
          size="md"
          text={`+${rest.length}`}
          title={rest.map(formatPatternBadge).join(", ")}
        />
      ) : null}
      {onlyPricedModels ? (
        <Badge color="outline" size="md" text="Priced only" />
      ) : null}
    </span>
  );
}
