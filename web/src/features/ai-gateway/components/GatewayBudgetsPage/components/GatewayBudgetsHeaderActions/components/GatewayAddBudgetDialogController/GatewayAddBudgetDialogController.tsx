import { type ComponentProps, type ReactNode, useState } from "react";
import { keepPreviousData } from "@tanstack/react-query";

import { DialogController } from "@/src/components/design-system/DialogController/DialogController";
import {
  GatewayAddBudgetDialog,
  type GroupBudgetScopeChoice,
} from "@/src/features/ai-gateway/components/GatewayBudgetsPage/components/GatewayBudgetsHeaderActions/components/GatewayAddBudgetDialogController/components/GatewayAddBudgetDialog/GatewayAddBudgetDialog";
import {
  GATEWAY_SPEND_TABS,
  type GatewaySpendTab,
} from "@/src/features/ai-gateway/components/GatewayBudgetsPage/constants/gatewaySpendTabs";
import { useAddGatewayBudgets } from "@/src/features/ai-gateway/components/GatewayBudgetsPage/hooks/useAddGatewayBudgets";
import { useCaptureGatewayBudgetChange } from "@/src/features/ai-gateway/hooks/useCaptureGatewayBudgetChange";
import { useGatewaySettingsAccess } from "@/src/features/ai-gateway/hooks/useGatewaySettingsAccess";
import { GATEWAY_PAGE_SLUGS } from "@/src/features/ai-gateway/constants/gatewayPageSlugs";
import { buildGatewayPagePath } from "@/src/features/ai-gateway/fns/gatewayUrls/buildGatewayPagePath";
import { api, type RouterOutputs } from "@/src/utils/api";

const TARGET_OPTION_LIMIT = 50;
const ALREADY_BUDGETED = {
  disabled: true,
  secondaryLabel: "Has a budget",
} as const;

const ADMIN_DEFAULT_BUDGET = {
  disabled: true,
  secondaryLabel: "Default budget set by an admin",
} as const;

type GatewayAddBudgetDialogProps = ComponentProps<
  typeof GatewayAddBudgetDialog
>;

type GatewayBudgetRow =
  RouterOutputs["aiGateway"]["listBudgets"]["rows"][number];

type GatewayAddedBudgets = {
  targetType: GatewaySpendTab;
  /** Rows selected in the table; those without a budget of their own start selected. */
  selectedRows: GatewayBudgetRow[];
};

type GatewayAddBudgetDialogControllerProps = {
  organizationId: string;
  children: (control: {
    openDialog: (budgets: GatewayAddedBudgets) => void;
  }) => ReactNode;
};

/** Adds a budget to keys or users without one; members only to their own keys. */
export function GatewayAddBudgetDialogController({
  organizationId,
  children,
}: GatewayAddBudgetDialogControllerProps) {
  const { canManageGateway, spendBudgetUnavailableReason } =
    useGatewaySettingsAccess(organizationId);
  const modelsHref = canManageGateway
    ? buildGatewayPagePath(organizationId, GATEWAY_PAGE_SLUGS.models)
    : undefined;
  const { addBudgets, mutation } = useAddGatewayBudgets(organizationId);
  const captureBudgetChange = useCaptureGatewayBudgetChange(organizationId);

  return (
    <DialogController<GatewayAddedBudgets>
      onBeforeClose={() => !mutation.isPending}
      onDismiss={() => mutation.reset()}
      renderDialog={({ state, closeDialog }) => (
        <ConnectedGatewayAddBudgetDialog
          organizationId={organizationId}
          targetType={state.targetType}
          selectedRows={state.selectedRows}
          unavailableReason={spendBudgetUnavailableReason}
          modelsHref={modelsHref}
          errorMessage={
            mutation.isError ? (mutation.error?.message ?? "Try again.") : null
          }
          isSubmitting={mutation.isPending}
          onSubmit={async ({ targetIds, spendLimit, groupScope }) => {
            const added = await addBudgets({
              tab: state.targetType,
              scope: groupScope,
              subjectIds: targetIds,
              spendLimit,
            });
            if (!added) return;
            captureBudgetChange({
              surface: "budgets_page",
              scope: groupScope ?? GATEWAY_SPEND_TABS[state.targetType].scope,
              subjectCount: targetIds.length,
              spendLimit,
            });
            closeDialog();
            mutation.reset();
          }}
        />
      )}
    >
      {({ openDialog }) => children({ openDialog })}
    </DialogController>
  );
}

/** Searches the keys, users, or groups the budget can be added to while the dialog is open. */
function ConnectedGatewayAddBudgetDialog({
  organizationId,
  selectedRows,
  onSubmit,
  ...props
}: Omit<
  GatewayAddBudgetDialogProps,
  "targetPicker" | "initialTargets" | "groupScope" | "onSubmit"
> & {
  organizationId: string;
  selectedRows: GatewayBudgetRow[];
  onSubmit: (budget: {
    targetIds: string[];
    spendLimit: Parameters<
      GatewayAddBudgetDialogProps["onSubmit"]
    >[0]["spendLimit"];
    groupScope?: GroupBudgetScopeChoice;
  }) => void;
}) {
  const { targetType } = props;
  const [search, setSearch] = useState("");
  const [groupScope, setGroupScope] = useState<GroupBudgetScopeChoice>("GROUP");

  const candidates = api.aiGateway.listBudgets.useQuery(
    {
      orgId: organizationId,
      scope: GATEWAY_SPEND_TABS[targetType].scope,
      searchQuery: search,
      status: "all",
      page: 0,
      limit: TARGET_OPTION_LIMIT,
    },
    { placeholderData: keepPreviousData },
  );
  const effectiveGroupScope = targetType === "groups" ? groupScope : undefined;
  const candidateRows = candidates.data?.rows ?? [];
  const options = candidateRows.map((row) =>
    toTargetOption(targetType, row, effectiveGroupScope),
  );
  const initialTargets = selectedRows
    .map((row) => toTargetOption(targetType, row, effectiveGroupScope))
    .filter((option) => !option.disabled);
  const resolveTargetsForScope = (
    currentTargets: GatewayAddBudgetDialogProps["initialTargets"],
    isTargetsDirty: boolean,
    nextScope: GroupBudgetScopeChoice,
  ) => {
    if (!isTargetsDirty) {
      return selectedRows
        .map((row) => toTargetOption(targetType, row, nextScope))
        .filter((option) => !option.disabled);
    }
    return currentTargets.filter((target) => {
      const row =
        candidateRows.find(
          (candidate) => candidate.subjectId === target.value,
        ) ??
        selectedRows.find((candidate) => candidate.subjectId === target.value);
      return !row || toUnavailableTarget(row, nextScope) === undefined;
    });
  };

  return (
    <GatewayAddBudgetDialog
      {...props}
      groupScope={
        targetType === "groups"
          ? {
              value: groupScope,
              onChange: setGroupScope,
              resolveTargetsForScope,
            }
          : undefined
      }
      initialTargets={initialTargets}
      targetPicker={{
        options,
        search,
        onSearchChange: setSearch,
        isLoading: candidates.isLoading,
      }}
      onSubmit={(budget) =>
        onSubmit({ ...budget, groupScope: effectiveGroupScope })
      }
    />
  );
}

/** Keys show their user; users show their email; groups show their member count. Those with a budget are disabled. */
function toTargetOption(
  targetType: GatewaySpendTab,
  row: GatewayBudgetRow,
  groupScope?: GroupBudgetScopeChoice,
): GatewayAddBudgetDialogProps["targetPicker"]["options"][number] {
  const budgeted = toUnavailableTarget(row, groupScope);
  if (targetType === "apiKeys") {
    return {
      value: row.subjectId,
      label: row.name,
      secondaryLabel: row.user?.name ?? undefined,
      ...budgeted,
    };
  }
  if (targetType === "groups") {
    const memberCount = row.memberCount ?? 0;
    return {
      value: row.subjectId,
      label: row.name,
      secondaryLabel: `${memberCount} ${memberCount === 1 ? "member" : "members"}`,
      ...budgeted,
    };
  }
  return {
    value: row.subjectId,
    label:
      row.user?.name && row.user.email
        ? `${row.user.name} (${row.user.email})`
        : row.name,
    ...budgeted,
  };
}

/** Rows on the default have no budget of their own, but only admins may replace it. */
function toUnavailableTarget(
  row: GatewayBudgetRow,
  groupScope?: GroupBudgetScopeChoice,
) {
  if (groupScope === "GROUP_MEMBER_DEFAULT") {
    if (row.memberDefaultLimit !== null && !row.isMemberDefaultInherited) {
      return ALREADY_BUDGETED;
    }
    return undefined;
  }
  if (row.spendLimit !== null && !row.isDefault) return ALREADY_BUDGETED;
  if (!row.isEditable) return ADMIN_DEFAULT_BUDGET;
  return undefined;
}
