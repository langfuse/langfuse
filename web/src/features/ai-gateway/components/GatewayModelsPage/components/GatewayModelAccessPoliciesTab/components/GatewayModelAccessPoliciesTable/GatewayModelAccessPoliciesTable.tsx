import {
  Globe,
  KeyRound,
  Pencil,
  RotateCcw,
  Trash,
  User,
  Users,
} from "@langfuse/icons";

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
  onResetDefault: (policy: GatewayModelAccessPolicyRow) => void;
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
    renderCell: (_name, { row }) => (
      <div className="ph-no-capture flex min-w-0 items-center gap-2">
        <span className="truncate" title={row.original.name}>
          {row.original.name}
        </span>
        {row.original.isDefault ? (
          <Badge text="Default" color="filled" size="sm" />
        ) : null}
      </div>
    ),
  },
);

const modelsColumn = createTableColumn<GatewayModelAccessPolicyRow, string[]>({
  accessorFn: (row) => row.allowedModels,
  id: "models",
  header: "Models",
  size: 320,
  minSize: 200,
  sensitive: true,
  enableResizing: false,
  loadingCell: <SkeletonText length={20} />,
  renderCell: (patterns) => <PolicyModelsCell patterns={patterns ?? []} />,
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
  onResetDefault,
}: GatewayModelAccessPoliciesTableProps) {
  const safeSelectColumn: LangfuseColumnDef<GatewayModelAccessPolicyRow> = {
    ...selectColumn,
    size: 32,
    minSize: 32,
    maxSize: 32,
    enableResizing: false,
    cell: (ctx) => {
      if (ctx.row.original.isDefault) return null;
      return typeof selectColumn.cell === "function"
        ? selectColumn.cell(ctx)
        : null;
    },
  };

  const getRowActions = (row: GatewayModelAccessPolicyRow) => {
    if (row.isDefault) {
      return [
        {
          id: "edit",
          type: "item" as const,
          title: "Edit default access",
          icon: Pencil,
          onClick: () => onEditPolicy(row),
        },
        ...(row.isCustomized
          ? [
              {
                id: "reset",
                type: "item" as const,
                title: "Reset to all enabled models",
                icon: RotateCcw,
                onClick: () => onResetDefault(row),
              },
            ]
          : []),
      ];
    }
    return [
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
  };

  return (
    <TableCard
      tableName="gateway-model-access-policies"
      columns={[
        safeSelectColumn,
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
      noResultsMessage="No access policies match your search."
    />
  );
}

function PolicyModelsCell({ patterns }: { patterns: readonly string[] }) {
  if (patterns.length === 0) {
    return <span className="text-muted-foreground">No models</span>;
  }
  if (patterns.length === 1 && patterns[0] === "*") {
    return <span className="text-muted-foreground">All enabled models</span>;
  }
  const [first, second, ...rest] = patterns;
  return (
    <span className="ph-no-capture flex min-w-0 items-center gap-1">
      {first !== undefined ? (
        <Badge color="filled" size="md" text={first} />
      ) : null}
      {second !== undefined ? (
        <Badge color="filled" size="md" text={second} />
      ) : null}
      {rest.length > 0 ? (
        <Badge
          color="filled"
          size="md"
          text={`+${rest.length}`}
          title={rest.join(", ")}
        />
      ) : null}
    </span>
  );
}
