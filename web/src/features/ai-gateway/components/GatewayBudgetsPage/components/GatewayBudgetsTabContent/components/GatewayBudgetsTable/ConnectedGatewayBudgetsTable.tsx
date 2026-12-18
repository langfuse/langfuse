import { ArrowUpRight } from "@langfuse/icons";

import { ConfirmationDialogController } from "@/src/components/design-system/ConfirmationDialogController/ConfirmationDialogController";
import { SelectionBarSlotProvider } from "@/src/components/design-system/SelectionBarSlotProvider/SelectionBarSlotProvider";
import type { AsyncTableData } from "@/src/components/design-system/table/Table";
import { TableSelectionManager } from "@/src/features/table/components/TableSelectionManager";
import { GatewayBudgetsSelectionBar } from "@/src/features/ai-gateway/components/GatewayBudgetsPage/components/GatewayBudgetsTabContent/components/GatewayBudgetsTable/components/GatewayBudgetsSelectionBar/GatewayBudgetsSelectionBar";
import { GatewayEditBudgetDialogController } from "@/src/features/ai-gateway/components/GatewayBudgetsPage/components/GatewayBudgetsTabContent/components/GatewayBudgetsTable/components/GatewayEditBudgetDialogController/GatewayEditBudgetDialogController";
import {
  GATEWAY_SPEND_TABS,
  type GatewaySpendTab,
} from "@/src/features/ai-gateway/components/GatewayBudgetsPage/constants/gatewaySpendTabs";
import type { useGatewayBudgetsTableState } from "@/src/features/ai-gateway/components/GatewayBudgetsPage/hooks/useGatewayBudgetsTableState";
import { useSetGatewayBudgets } from "@/src/features/ai-gateway/components/GatewayBudgetsPage/hooks/useSetGatewayBudgets";
import { GatewayDefaultBudgetDialogController } from "@/src/features/ai-gateway/components/GatewayBudgetsPage/components/GatewayDefaultBudgetDialogController/GatewayDefaultBudgetDialogController";
import { formatGatewayDefaultBudgetLabel } from "@/src/features/ai-gateway/components/GatewayBudgetsPage/fns/formatGatewayDefaultBudgetLabel";
import { GatewayResetBudgetDialogController } from "@/src/features/ai-gateway/components/GatewayResetBudgetDialogController/GatewayResetBudgetDialogController";
import { GATEWAY_GROUPS_ENTITLEMENT } from "@/src/features/ai-gateway/constants/gatewayGroupsEntitlement";
import { useHasEntitlement } from "@/src/features/entitlements/hooks";
import { groupDialogHref } from "@/src/features/groups/groupDialogLink";
import { useHasOrganizationAccess } from "@/src/features/rbac/utils/checkOrganizationAccess";
import { useCaptureGatewayBudgetChange } from "@/src/features/ai-gateway/hooks/useCaptureGatewayBudgetChange";
import { useGatewayEntityFilter } from "@/src/features/ai-gateway/hooks/useGatewayEntityFilter";
import { useGatewayIngestionNavProjectId } from "@/src/features/ai-gateway/hooks/useGatewayIngestionNavProjectId";
import { useGatewaySettingsAccess } from "@/src/features/ai-gateway/hooks/useGatewaySettingsAccess";
import { useQueryOrganization } from "@/src/features/organizations/hooks";
import {
  type GatewayBudgetRow,
  GatewayBudgetsTable,
} from "./GatewayBudgetsTable";

type ConnectedGatewayBudgetsTableProps = {
  organizationId: string;
  tab: GatewaySpendTab;
  table: ReturnType<typeof useGatewayBudgetsTableState>;
};

const notEditableReasons = {
  apiKeys: "Some selected key budgets were set by a gateway admin.",
  users: "Only gateway admins can change user budgets.",
  groups: "Only gateway admins can change group budgets.",
} as const satisfies Record<GatewaySpendTab, string>;

const defaultBudgetTooltips = {
  apiKeys: "The budget of every gateway key without a budget of its own.",
  users:
    "The budget of every user without a custom or group budget. It caps all of their gateway keys.",
  groups:
    "The default user budget applied to members of groups without a budget of their own.",
} as const satisfies Record<GatewaySpendTab, string>;

const removeConfirmationBySubject = {
  key: "Requests with these keys are no longer capped by their own budget.",
  user: "These users' keys are no longer capped by a custom user budget.",
  group:
    "These groups are no longer capped by a shared group budget. Per-member defaults are kept.",
} as const satisfies Record<"key" | "user" | "group", string>;

/**
 * Ticking row checkboxes selects rows for bulk actions and filters the spend
 * chart. Selecting every row on the page offers selecting all matching rows
 * across pages, as in the product's other multi-select tables.
 */
export function ConnectedGatewayBudgetsTable({
  organizationId,
  tab,
  table,
}: ConnectedGatewayBudgetsTableProps) {
  const { subject, defaultSubject } = GATEWAY_SPEND_TABS[tab];
  const { canManageGateway } = useGatewaySettingsAccess(organizationId);
  const organization = useQueryOrganization();
  const ingestionProjectId = useGatewayIngestionNavProjectId(organization);
  const { budgets, selectionStore, selectedRows, selectAll, clearSelection } =
    table;
  const { selectActionColumn } = TableSelectionManager<GatewayBudgetRow>({
    projectId: "",
    tableName: "gateway-budgets",
    setSelectedRows: selectionStore.getState().actions.setRowSelection,
    setSelectAll: selectionStore.getState().actions.setSelectAll,
    selectionStore,
  });
  const { setBudgets, mutation: removal } =
    useSetGatewayBudgets(organizationId);
  const captureBudgetChange = useCaptureGatewayBudgetChange(organizationId);
  const hasGroupsEntitlement = useHasEntitlement(GATEWAY_GROUPS_ENTITLEMENT);
  const canReadGroups = useHasOrganizationAccess({
    organizationId,
    scope: "groups:read",
  });
  const showUserFilter = canManageGateway && tab === "apiKeys";
  const showGroupFilter =
    canManageGateway &&
    hasGroupsEntitlement &&
    (tab === "users" || tab === "apiKeys");
  const userFilter = useGatewayEntityFilter({
    organizationId,
    kind: "users",
    enabled: showUserFilter,
    value: table.userIds.value,
    onChange: table.userIds.onChange,
  });
  const groupFilter = useGatewayEntityFilter({
    organizationId,
    kind: "groups",
    enabled: showGroupFilter,
    value: table.groupIds.value,
    onChange: table.groupIds.onChange,
  });
  const totalCount = budgets.data?.totalCount ?? null;
  const pageRows = budgets.data?.rows ?? [];
  const selectedCount = selectAll
    ? (totalCount ?? selectedRows.length)
    : selectedRows.length;
  // Under select-all the server checks each matching row and refuses the whole change if one is not editable.
  const editDisabledReason =
    selectAll || selectedRows.every((row) => row.isEditable)
      ? undefined
      : notEditableReasons[tab];
  const removeDisabledReason =
    selectAll || selectedRows.every(isGatewayBudgetRemovable)
      ? undefined
      : notEditableReasons[tab];
  const bulkTarget = selectAll
    ? table.matching
    : {
        type: "ids" as const,
        subjectIds: selectedRows.map((row) => row.subjectId),
      };

  return (
    <GatewayDefaultBudgetDialogController
      organizationId={organizationId}
      subject={defaultSubject}
    >
      {({ openDialog: openDefaultDialog, defaultBudget }) => (
        <GatewayResetBudgetDialogController
          organizationId={organizationId}
          surface="budgets_page"
        >
          {({ openDialog: openResetDialog }) => (
            <GatewayEditBudgetDialogController
              organizationId={organizationId}
              subject={subject}
            >
              {({ openDialog }) => (
                <SelectionBarSlotProvider>
                  <>
                    <GatewayBudgetsTable
                      tab={tab}
                      data={toTableData(budgets)}
                      ingestionProjectId={ingestionProjectId}
                      getGroupHref={
                        hasGroupsEntitlement && canReadGroups
                          ? (groupId) =>
                              groupDialogHref(organizationId, groupId)
                          : undefined
                      }
                      selectColumn={{
                        ...selectActionColumn,
                        cellClassName: selectActionColumn.cellClassName
                          ? `${selectActionColumn.cellClassName} cursor-default`
                          : "cursor-default",
                        enableResizing: false,
                      }}
                      onEditBudget={(row, groupScope) => {
                        const isMemberDefault =
                          groupScope === "GROUP_MEMBER_DEFAULT";
                        const hasExisting = isMemberDefault
                          ? row.memberDefaultLimit !== null &&
                            !row.isMemberDefaultInherited
                          : row.spendLimit !== null && !row.isDefault;
                        openDialog({
                          tab,
                          scope: groupScope,
                          target: { type: "ids", subjectIds: [row.subjectId] },
                          count: 1,
                          name: row.name,
                          spendLimit: isMemberDefault
                            ? row.memberDefaultLimit
                            : row.spendLimit,
                          existingBudgetCount: hasExisting ? 1 : 0,
                        });
                      }}
                      onResetBudget={(row, groupScope) =>
                        openResetDialog({
                          scope: groupScope ?? GATEWAY_SPEND_TABS[tab].scope,
                          subjectId: row.subjectId,
                          name: row.name,
                          isDefault:
                            groupScope === "GROUP_MEMBER_DEFAULT"
                              ? row.isMemberDefaultInherited
                              : row.isDefault,
                          groupName: row.budgetGroup?.name ?? null,
                        })
                      }
                      toolbarActions={
                        canManageGateway
                          ? [
                              ...(tab === "groups" &&
                              hasGroupsEntitlement &&
                              canReadGroups
                                ? [
                                    {
                                      id: "groupsSettings",
                                      label: "Groups",
                                      trailingIcon: (
                                        <ArrowUpRight size="sm" aria-hidden />
                                      ),
                                      variant: "outline" as const,
                                      title:
                                        "Manage groups in organization settings",
                                      href: `/organization/${organizationId}/settings/groups`,
                                    },
                                  ]
                                : []),
                              {
                                id: "defaultBudget",
                                label:
                                  formatGatewayDefaultBudgetLabel(
                                    defaultBudget,
                                  ),
                                variant: "outline",
                                title: defaultBudgetTooltips[tab],
                                // The dialog prefills the current default, so it opens once that has loaded.
                                disabled: defaultBudget === undefined,
                                onClick: openDefaultDialog,
                              },
                            ]
                          : undefined
                      }
                      search={table.search}
                      status={table.status}
                      userFilter={showUserFilter ? userFilter : undefined}
                      groupFilter={showGroupFilter ? groupFilter : undefined}
                      pagination={{
                        mode: "offset",
                        totalCount,
                        ...table.pagination,
                      }}
                    />
                    <ConfirmationDialogController
                      title={`Remove ${selectedCount} ${subject} ${selectedCount === 1 ? "budget" : "budgets"}?`}
                      text={removeConfirmationBySubject[subject]}
                      confirmLabel="Remove"
                      variant="destructive"
                      loading={removal.isPending}
                      error={removal.error?.message}
                      onAfterDismiss={() => removal.reset()}
                      onConfirm={async () => {
                        const removed = await setBudgets({
                          tab,
                          subjects: bulkTarget,
                          spendLimit: null,
                        });
                        if (!removed)
                          throw new Error("Budgets could not be removed.");
                        captureBudgetChange({
                          surface: "budgets_page",
                          scope: GATEWAY_SPEND_TABS[tab].scope,
                          subjectCount: selectedCount,
                          spendLimit: null,
                        });
                        clearSelection();
                      }}
                    >
                      {({ openDialog: openRemoveDialog }) => (
                        <GatewayBudgetsSelectionBar
                          selection={{
                            selectAll,
                            onSelectAll: () =>
                              selectionStore
                                .getState()
                                .actions.setSelectAll(true),
                            selectedCount: selectedRows.length,
                            pageSelectedCount: selectedRows.length,
                            pageSize: table.pagination.state.pageSize,
                            pageIndex: table.pagination.state.pageIndex,
                            totalCount,
                            hasNextPage: false,
                            isApproximate: false,
                          }}
                          isSaving={removal.isPending}
                          editDisabledReason={editDisabledReason ?? null}
                          removeDisabledReason={removeDisabledReason ?? null}
                          onClear={clearSelection}
                          onEdit={() => {
                            const first = selectedRows[0] ?? pageRows[0];
                            if (!first) return;
                            openDialog({
                              tab,
                              target: bulkTarget,
                              count: selectedCount,
                              name: first.name,
                              spendLimit: first.spendLimit,
                              existingBudgetCount: selectAll
                                ? null
                                : selectedRows.filter(
                                    (row) =>
                                      row.spendLimit !== null && !row.isDefault,
                                  ).length,
                              onAfterSave: clearSelection,
                            });
                          }}
                          removeLabel={
                            // Removing a key or user budget falls back to the org default while one is set;
                            // shared group totals have no org default.
                            tab !== "groups" && defaultBudget
                              ? "Use default budget"
                              : "Remove budget"
                          }
                          onRemove={openRemoveDialog}
                        />
                      )}
                    </ConfirmationDialogController>
                  </>
                </SelectionBarSlotProvider>
              )}
            </GatewayEditBudgetDialogController>
          )}
        </GatewayResetBudgetDialogController>
      )}
    </GatewayDefaultBudgetDialogController>
  );
}

/** Removing a budget is a no-op for rows without one of their own, so members may remove only limits they set. */
function isGatewayBudgetRemovable(row: GatewayBudgetRow) {
  return row.spendLimit === null || row.isDefault || row.canResetBudget;
}

function toTableData(query: {
  isError: boolean;
  data?: { rows: GatewayBudgetRow[] };
}): AsyncTableData<GatewayBudgetRow[]> {
  if (query.isError) {
    return { status: "error", error: "Budgets could not be loaded." };
  }
  if (!query.data) return { status: "loading" };
  return { status: "success", data: query.data.rows };
}
