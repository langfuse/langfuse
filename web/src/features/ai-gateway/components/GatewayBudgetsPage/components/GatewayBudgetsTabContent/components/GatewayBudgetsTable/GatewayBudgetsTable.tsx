import type { SelectionBarProps } from "@/src/components/design-system/SelectionBar/SelectionBar";
import { Ban, ListTree, Pencil, RotateCcw, Users } from "@langfuse/icons";

import {
  TableCard,
  type TableCardProps,
} from "@/src/components/TableCard/TableCard";
import { CustomTooltip } from "@/src/components/design-system/CustomTooltip/CustomTooltip";
import type { PaginationBarProps } from "@/src/components/design-system/PaginationBar/PaginationBar";
import { createDateTableColumn } from "@/src/components/design-system/table/columns/createDateTableColumn";
import { createTextTableColumn } from "@/src/components/design-system/table/columns/createTextTableColumn";
import { createUserTableColumn } from "@/src/components/design-system/table/columns/createUserTableColumn";
import { createTableColumn } from "@/src/components/design-system/table/columns/utils/createTableColumn";
import type { TableProps } from "@/src/components/design-system/table/Table";
import type { RouterOutputs } from "@/src/utils/api";
import type { LangfuseColumnDef } from "@/src/components/table/types";
import {
  GATEWAY_BUDGET_STATUSES,
  type GatewayBudgetStatus,
} from "@/src/features/ai-gateway/constants/gatewayBudgetStatuses";
import {
  GATEWAY_ADMIN_SET_BUDGET_CHANGE_REASON,
  GATEWAY_ADMIN_SET_BUDGET_RESET_REASON,
  GATEWAY_ADMIN_SET_BUDGET_SHORT_REASON,
} from "@/src/features/ai-gateway/constants/gatewayAdminSetBudgetReasons";
import {
  GATEWAY_SPEND_TABS,
  type GatewaySpendTab,
} from "@/src/features/ai-gateway/components/GatewayBudgetsPage/constants/gatewaySpendTabs";
import { buildGatewayTracesHref } from "@/src/features/ai-gateway/fns/gatewayUrls/buildGatewayTracesHref";
import { createGatewayTableRowClickHandler } from "@/src/features/ai-gateway/fns/createGatewayTableRowClickHandler";
import { formatGatewaySpendBudget } from "@/src/features/ai-gateway/fns/formatGatewaySpendBudget";
import { formatGatewaySpendBudgetResetsAt } from "@/src/features/ai-gateway/fns/formatGatewaySpendBudgetResetsAt";
import { GatewayDefaultBudgetTag } from "@/src/features/ai-gateway/components/GatewayDefaultBudgetTag/GatewayDefaultBudgetTag";
import { GatewayGroupBudgetTag } from "@/src/features/ai-gateway/components/GatewayBudgetsPage/components/GatewayBudgetsTabContent/components/GatewayBudgetsTable/components/GatewayGroupBudgetTag/GatewayGroupBudgetTag";
import { GatewaySpendBudgetBadge } from "@/src/features/ai-gateway/components/GatewaySpendBudgetBadge/GatewaySpendBudgetBadge";
import {
  GatewaySubjectFilterDropdown,
  type GatewaySubjectFilterDropdownProps,
} from "@/src/features/ai-gateway/components/GatewaySubjectFilterDropdown/GatewaySubjectFilterDropdown";
import {
  getGatewaySpendLimitWindowEnd,
  getGatewaySpendLimitWindowStart,
} from "@/src/features/ai-gateway/fns/gatewaySpendLimitWindow";
import { gatewaySpendBudgetIntervalOptions } from "@/src/features/ai-gateway/constants/gatewaySpendBudgetIntervalOptions";

/** One key or user with its budget, if any, as the server lists them. */
export type GatewayBudgetRow =
  RouterOutputs["aiGateway"]["listBudgets"]["rows"][number];

type GatewayBudgetsTableProps = Pick<TableProps<GatewayBudgetRow>, "data"> & {
  tab: GatewaySpendTab;
  pagination: PaginationBarProps;
  search: { value: string; onChange: (value: string) => void };
  status: {
    value: GatewayBudgetStatus;
    onChange: (value: GatewayBudgetStatus) => void;
  };
  userFilter?: GatewaySubjectFilterDropdownProps;
  groupFilter?: GatewaySubjectFilterDropdownProps;
  /** Selects rows for the spend chart and bulk changes. */
  selectColumn: LangfuseColumnDef<GatewayBudgetRow>;
  onEditBudget: (
    row: GatewayBudgetRow,
    groupScope?: "GROUP" | "GROUP_MEMBER_DEFAULT",
  ) => void;
  onResetBudget: (
    row: GatewayBudgetRow,
    groupScope?: "GROUP" | "GROUP_MEMBER_DEFAULT",
  ) => void;
  /** Configured ingestion project the user can open; hides "Show traces" when absent. */
  ingestionProjectId?: string | null;
  /** Link to a group's settings detail dialog; hides "View group" when absent. */
  getGroupHref?: (groupId: string) => string;
  /** Right of the search and filter, e.g. the default budget. */
  toolbarActions?: TableCardProps<GatewayBudgetRow>["toolbarActions"];
  selectionBar?: SelectionBarProps | null;
};

const statusOptions: { value: GatewayBudgetStatus; label: string }[] = [
  { value: "all", label: "All" },
  { value: "budgeted", label: "With budget" },
  { value: "default", label: "Default budget" },
  { value: "unlimited", label: "Unlimited" },
  { value: "exceeded", label: "Exceeded" },
];

/** Fits "Default budget" next to its radio dot in the open menu, which is as wide as the trigger. */
const STATUS_FILTER_MIN_WIDTH_PX = 160;

const budgetSkeleton = (
  <div className="bg-skeleton h-5 w-16 shrink-0 rounded-sm" />
);

const intervalLabels = new Map(
  gatewaySpendBudgetIntervalOptions.map(({ value, label }) => [value, label]),
);

const unlimitedBudgetCell = (
  <span className="text-muted-foreground font-mono text-xs">Unlimited</span>
);

const budgetColumn = (subject: "key" | "user") =>
  createTableColumn<GatewayBudgetRow, GatewayBudgetRow["spendLimit"]>({
    accessorFn: (row) => row.spendLimit,
    id: "budget",
    header: "Budget",
    size: 220,
    enableResizing: false,
    loadingCell: budgetSkeleton,
    renderCell: (spendLimit, { row }) => {
      if (!spendLimit) return unlimitedBudgetCell;
      const originGroupName = row.original.budgetGroup?.name ?? null;
      return (
        <span className="inline-flex items-center gap-2">
          <GatewaySpendBudgetBadge
            subject={subject}
            spendLimit={spendLimit}
            spentUsd={row.original.spentUsd}
            format="amounts"
          />
          {originGroupName !== null && (
            <GatewayGroupBudgetTag groupName={originGroupName} />
          )}
          {originGroupName === null && row.original.isDefault && (
            <GatewayDefaultBudgetTag subject={subject} />
          )}
        </span>
      );
    },
  });

const groupTotalBudgetColumn = createTableColumn<
  GatewayBudgetRow,
  GatewayBudgetRow["spendLimit"]
>({
  accessorFn: (row) => row.spendLimit,
  id: "groupBudget",
  header: "Group budget",
  size: 240,
  enableResizing: false,
  loadingCell: budgetSkeleton,
  renderCell: (spendLimit, { row }) => {
    if (!spendLimit) return unlimitedBudgetCell;
    return (
      <GatewaySpendBudgetBadge
        subject="group"
        spendLimit={spendLimit}
        spentUsd={row.original.spentUsd}
        format="withInterval"
      />
    );
  },
});

const groupMemberDefaultColumn = createTableColumn<
  GatewayBudgetRow,
  GatewayBudgetRow["memberDefaultLimit"]
>({
  accessorFn: (row) => row.memberDefaultLimit,
  id: "memberDefault",
  header: "Member default",
  size: 240,
  enableResizing: false,
  loadingCell: budgetSkeleton,
  renderCell: (memberDefaultLimit, { row }) => {
    if (!memberDefaultLimit) return unlimitedBudgetCell;
    const formattedLimit = formatGatewaySpendBudget(memberDefaultLimit);
    const resetsAt = formatGatewaySpendBudgetResetsAt(
      memberDefaultLimit.interval,
    );
    const resetSentence = resetsAt ? `Resets on ${resetsAt}.` : "Never resets.";
    return (
      <span className="inline-flex items-center gap-2">
        <CustomTooltip
          content={
            <span className="flex flex-col gap-0.5">
              <span className="font-bold">Per-member default</span>
              <span className="text-muted-foreground text-xs">
                Each member without a custom user budget gets {formattedLimit}{" "}
                across all their keys. {resetSentence}
              </span>
            </span>
          }
        >
          {({ getTriggerProps }) => (
            <span
              {...getTriggerProps()}
              tabIndex={0}
              className="inline-flex items-center gap-1 font-mono text-xs"
            >
              <span>{formattedLimit}</span>
              <span className="text-muted-foreground">/ member</span>
            </span>
          )}
        </CustomTooltip>
        {row.original.isMemberDefaultInherited && (
          <GatewayDefaultBudgetTag subject="group" />
        )}
      </span>
    );
  },
});

const groupSkeleton = (
  <div className="flex items-center gap-2">
    <div className="bg-skeleton size-4 shrink-0 rounded-sm" />
    <div className="bg-skeleton h-3.5 w-28 rounded-md" />
  </div>
);

const groupColumn = createTableColumn<
  GatewayBudgetRow,
  GatewayBudgetRow["name"]
>({
  accessorFn: (row) => row.name,
  id: "group",
  header: "Group",
  size: 240,
  enableResizing: false,
  loadingCell: groupSkeleton,
  renderCell: (name) => (
    <span className="ph-no-capture inline-flex min-w-0 items-center gap-2">
      <Users size="sm" color="muted" aria-hidden />
      <span className="truncate text-sm" title={name ?? undefined}>
        {name}
      </span>
    </span>
  ),
});

const membersColumn = createTextTableColumn<GatewayBudgetRow>({
  accessorFn: (row) => String(row.memberCount ?? 0),
  id: "members",
  header: "Members",
  size: 100,
  enableResizing: false,
});

const resetsColumn = createTextTableColumn<GatewayBudgetRow>({
  accessorFn: (row) =>
    row.spendLimit ? intervalLabels.get(row.spendLimit.interval) : undefined,
  id: "resets",
  header: "Resets",
  hideBelowMd: true,
  enableResizing: false,
});

const nextResetColumn = createDateTableColumn<GatewayBudgetRow>({
  accessorFn: (row) =>
    row.spendLimit
      ? (getGatewaySpendLimitWindowEnd(
          row.spendLimit.interval,
          getGatewaySpendLimitWindowStart(row.spendLimit.interval),
        ) ?? undefined)
      : undefined,
  id: "nextReset",
  header: "Next reset",
  mode: "relative",
  hideBelowMd: true,
  enableResizing: false,
});

const userColumn = createUserTableColumn<GatewayBudgetRow>({
  accessorFn: (row) => row.user,
  id: "user",
  header: "User",
  variant: "avatar",
  nullValue: "Service account",
  sensitive: true,
  enableResizing: false,
});

const columnsByTab: Record<
  GatewaySpendTab,
  LangfuseColumnDef<GatewayBudgetRow>[]
> = {
  apiKeys: [
    createTextTableColumn<GatewayBudgetRow>({
      accessorFn: (row) => row.name,
      id: "key",
      header: "Key",
      sensitive: true,
      enableResizing: false,
    }),
    userColumn,
    budgetColumn("key"),
    resetsColumn,
    nextResetColumn,
  ],
  users: [userColumn, budgetColumn("user"), resetsColumn, nextResetColumn],
  groups: [
    groupColumn,
    membersColumn,
    groupTotalBudgetColumn,
    groupMemberDefaultColumn,
  ],
};

const notEditableReasons = {
  users: "Only gateway admins can change user budgets.",
  groups: "Only gateway admins can change group budgets.",
  apiKeys: GATEWAY_ADMIN_SET_BUDGET_CHANGE_REASON,
} as const satisfies Record<GatewaySpendTab, string>;

const noBudgetResetReasons = {
  users: "This user has no budget to reset.",
  apiKeys: "This key has no budget to reset.",
} as const;

const copyByTab = {
  apiKeys: {
    searchPlaceholder: "Search keys",
    noBudgets: "No gateway keys yet.",
    noMatches: "No keys match the current filters.",
  },
  users: {
    searchPlaceholder: "Search users",
    noBudgets: "No gateway users yet.",
    noMatches: "No users match the current filters.",
  },
  groups: {
    searchPlaceholder: "Search groups",
    noBudgets: "No groups yet.",
    noMatches: "No groups match the current filters.",
  },
} as const satisfies Record<GatewaySpendTab, Record<string, string>>;

/** Gateway keys or users with their budgets; selected rows filter the spend chart. */
export function GatewayBudgetsTable({
  tab,
  data,
  pagination,
  search,
  status,
  userFilter,
  groupFilter,
  selectColumn,
  onEditBudget,
  onResetBudget,
  ingestionProjectId,
  getGroupHref,
  toolbarActions,
  selectionBar,
}: GatewayBudgetsTableProps) {
  const copy = copyByTab[tab];
  const isFiltered =
    search.value.trim().length > 0 ||
    status.value !== "all" ||
    (userFilter?.value.length ?? 0) > 0 ||
    (groupFilter?.value.length ?? 0) > 0;
  const handleRowClick = createGatewayTableRowClickHandler(
    (row: GatewayBudgetRow) => {
      if (!row.isEditable) return;
      if (tab === "groups") {
        onEditBudget(row, "GROUP");
        return;
      }
      onEditBudget(row);
    },
  );
  const isRowClickable = (row: GatewayBudgetRow) => row.isEditable;
  const getRowActions = (row: GatewayBudgetRow) => {
    if (tab === "groups") {
      return [
        {
          id: "editGroupBudget",
          type: "item" as const,
          title: "Edit group budget",
          icon: Pencil,
          disabled: row.isEditable
            ? undefined
            : { reason: notEditableReasons.groups },
          onClick: () => onEditBudget(row, "GROUP"),
        },
        {
          id: "editMemberDefault",
          type: "item" as const,
          title: "Edit member default",
          icon: Pencil,
          disabled: row.isEditable
            ? undefined
            : { reason: notEditableReasons.groups },
          onClick: () => onEditBudget(row, "GROUP_MEMBER_DEFAULT"),
        },
        {
          id: "resetGroupBudget",
          type: "item" as const,
          title: "Reset group budget",
          icon: RotateCcw,
          disabled: row.canResetBudget
            ? undefined
            : { reason: "This group has no shared group budget to reset." },
          onClick: () => onResetBudget(row, "GROUP"),
        },
        {
          id: "resetMemberDefault",
          type: "item" as const,
          title: "Reset member default",
          icon: RotateCcw,
          disabled: row.canResetMemberDefault
            ? undefined
            : { reason: "This group has no custom member default to reset." },
          onClick: () => onResetBudget(row, "GROUP_MEMBER_DEFAULT"),
        },
        ...(getGroupHref
          ? [
              {
                id: "viewGroup",
                type: "item" as const,
                title: "View group",
                icon: Users,
                href: getGroupHref(row.subjectId),
              },
            ]
          : []),
      ];
    }

    return [
      {
        id: "editBudget",
        type: "item" as const,
        title: "Edit budget",
        icon: Pencil,
        description:
          tab === "apiKeys" && !row.isEditable
            ? GATEWAY_ADMIN_SET_BUDGET_SHORT_REASON
            : undefined,
        disabled: row.isEditable
          ? undefined
          : { reason: notEditableReasons[tab] },
        onClick: () => onEditBudget(row),
      },
      {
        id: "resetBudget",
        type: "item" as const,
        title: "Reset budget",
        icon: isResetLockedByAdmin(row) ? Ban : RotateCcw,
        description: isResetLockedByAdmin(row)
          ? GATEWAY_ADMIN_SET_BUDGET_SHORT_REASON
          : undefined,
        disabled: getResetBudgetDisabled(row, tab),
        onClick: () => onResetBudget(row),
      },
      ...(ingestionProjectId
        ? [
            {
              id: "showTraces",
              type: "item" as const,
              title: "Show traces",
              icon: ListTree,
              href: buildGatewayTracesHref({
                projectId: ingestionProjectId,
                subject: tab === "apiKeys" ? "key" : "user",
                subjectId: row.subjectId,
              }),
            },
          ]
        : []),
    ];
  };

  return (
    <TableCard
      selectionBar={selectionBar}
      tableName={GATEWAY_SPEND_TABS[tab].tableName}
      height="fill"
      columns={[selectColumn, ...columnsByTab[tab]]}
      data={data}
      onRowClick={handleRowClick}
      isRowClickable={isRowClickable}
      actions={getRowActions}
      pagination={pagination}
      search={{ ...search, placeholder: copy.searchPlaceholder }}
      filters={[
        {
          id: "status",
          type: "select",
          label: "Status",
          placeholder: "All",
          options: statusOptions,
          value: status.value,
          onChange: (value) => status.onChange(toGatewayBudgetStatus(value)),
          minWidth: STATUS_FILTER_MIN_WIDTH_PX,
        },
        ...(userFilter
          ? [
              {
                id: "users",
                type: "custom" as const,
                content: <GatewaySubjectFilterDropdown {...userFilter} />,
              },
            ]
          : []),
        ...(groupFilter
          ? [
              {
                id: "groups",
                type: "custom" as const,
                content: <GatewaySubjectFilterDropdown {...groupFilter} />,
              },
            ]
          : []),
      ]}
      toolbarActions={toolbarActions}
      noResultsMessage={isFiltered ? copy.noMatches : copy.noBudgets}
    />
  );
}

function getResetBudgetDisabled(
  row: GatewayBudgetRow,
  tab: Exclude<GatewaySpendTab, "groups">,
) {
  if (!row.spendLimit) return { reason: noBudgetResetReasons[tab] };
  if (!row.canResetBudget) {
    return { reason: GATEWAY_ADMIN_SET_BUDGET_RESET_REASON };
  }
  return undefined;
}

function isResetLockedByAdmin(row: GatewayBudgetRow) {
  return row.spendLimit !== null && !row.canResetBudget;
}

function toGatewayBudgetStatus(value: string): GatewayBudgetStatus {
  return GATEWAY_BUDGET_STATUSES.find((status) => status === value) ?? "all";
}
