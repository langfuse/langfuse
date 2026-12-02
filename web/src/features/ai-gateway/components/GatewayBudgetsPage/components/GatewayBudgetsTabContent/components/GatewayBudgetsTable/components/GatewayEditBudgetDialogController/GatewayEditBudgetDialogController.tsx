import { type ReactNode, useState } from "react";

import { DialogController } from "@/src/components/design-system/DialogController/DialogController";
import { GatewayBudgetDialog } from "@/src/features/ai-gateway/components/GatewayBudgetsPage/components/GatewayBudgetDialog/GatewayBudgetDialog";
import {
  GATEWAY_SPEND_TABS,
  type GatewaySpendTab,
} from "@/src/features/ai-gateway/components/GatewayBudgetsPage/constants/gatewaySpendTabs";
import {
  type GatewayBudgetTarget,
  useSetGatewayBudgets,
} from "@/src/features/ai-gateway/components/GatewayBudgetsPage/hooks/useSetGatewayBudgets";
import { useCaptureGatewayBudgetChange } from "@/src/features/ai-gateway/hooks/useCaptureGatewayBudgetChange";
import { useGatewayDefaultBudget } from "@/src/features/ai-gateway/hooks/useGatewayDefaultBudget";
import { useGatewaySettingsAccess } from "@/src/features/ai-gateway/hooks/useGatewaySettingsAccess";
import { GATEWAY_PAGE_SLUGS } from "@/src/features/ai-gateway/constants/gatewayPageSlugs";
import { buildGatewayPagePath } from "@/src/features/ai-gateway/fns/gatewayUrls/buildGatewayPagePath";
import type { GatewaySpendLimit } from "@/src/features/ai-gateway/types/gatewaySpendLimit";

export type GatewayEditedBudgets = {
  tab: GatewaySpendTab;
  /** Overrides the tab scope on the Groups tab to edit either shared totals or member defaults. */
  scope?: "GROUP" | "GROUP_MEMBER_DEFAULT";
  /** The keys, users, or groups whose budgets change together. */
  target: GatewayBudgetTarget;
  count: number;
  /** Shown when only one key, user, or group changes. */
  name?: string;
  /** Prefills the form; null when the first of them has no budget yet. */
  spendLimit: GatewaySpendLimit | null;
  /** How many of them already have a budget that saving replaces; null when unknown. */
  existingBudgetCount: number | null;
  onAfterSave?: () => void;
};

type GatewayEditBudgetDialogControllerProps = {
  organizationId: string;
  subject: "key" | "user" | "group";
  children: (control: {
    openDialog: (budgets: GatewayEditedBudgets) => void;
  }) => ReactNode;
};

/** Updates or deletes key, user, or group budgets; the server checks who may. */
export function GatewayEditBudgetDialogController({
  organizationId,
  subject,
  children,
}: GatewayEditBudgetDialogControllerProps) {
  const { canManageGateway, spendBudgetUnavailableReason } =
    useGatewaySettingsAccess(organizationId);
  const modelsHref = canManageGateway
    ? buildGatewayPagePath(organizationId, GATEWAY_PAGE_SLUGS.models)
    : undefined;
  const { setBudgets, mutation } = useSetGatewayBudgets(organizationId);
  const defaultBudget = useGatewayDefaultBudget(
    organizationId,
    subject === "key" ? "key" : "user",
  );
  const captureBudgetChange = useCaptureGatewayBudgetChange(organizationId);

  const save = async (
    budgets: GatewayEditedBudgets,
    spendLimit: GatewaySpendLimit | null,
    closeDialog: () => void,
    groupScope?: "GROUP" | "GROUP_MEMBER_DEFAULT",
  ) => {
    const resolvedScope =
      budgets.tab === "groups"
        ? (groupScope ?? budgets.scope ?? "GROUP")
        : undefined;
    const saved = await setBudgets({
      tab: budgets.tab,
      scope: resolvedScope,
      subjects: budgets.target,
      spendLimit,
    });
    if (!saved) return;
    captureBudgetChange({
      surface: "budgets_page",
      scope: resolvedScope ?? GATEWAY_SPEND_TABS[budgets.tab].scope,
      subjectCount: budgets.count,
      spendLimit,
    });
    budgets.onAfterSave?.();
    closeDialog();
    mutation.reset();
  };

  return (
    <DialogController<GatewayEditedBudgets>
      onBeforeClose={() => !mutation.isPending}
      onDismiss={() => mutation.reset()}
      renderDialog={({ state, closeDialog }) => (
        <EditBudgetDialogContent
          state={state}
          hasDefault={Boolean(defaultBudget)}
          unavailableReason={spendBudgetUnavailableReason}
          modelsHref={modelsHref}
          errorMessage={
            mutation.isError ? (mutation.error?.message ?? "Try again.") : null
          }
          isSubmitting={mutation.isPending}
          onSubmit={(spendLimit, groupScope) =>
            save(state, spendLimit, closeDialog, groupScope)
          }
          onRemove={() => save(state, null, closeDialog)}
        />
      )}
    >
      {({ openDialog }) => children({ openDialog })}
    </DialogController>
  );
}

function EditBudgetDialogContent({
  state,
  hasDefault,
  unavailableReason,
  modelsHref,
  errorMessage,
  isSubmitting,
  onSubmit,
  onRemove,
}: {
  state: GatewayEditedBudgets;
  hasDefault: boolean;
  unavailableReason?: string;
  modelsHref?: string;
  errorMessage: string | null;
  isSubmitting: boolean;
  onSubmit: (
    spendLimit: GatewaySpendLimit,
    groupScope?: "GROUP" | "GROUP_MEMBER_DEFAULT",
  ) => void;
  onRemove: () => void;
}) {
  const [groupScope, setGroupScope] = useState<
    "GROUP" | "GROUP_MEMBER_DEFAULT"
  >(state.scope ?? "GROUP");
  const effectiveBudgets: GatewayEditedBudgets =
    state.tab === "groups" ? { ...state, scope: groupScope } : state;

  return (
    <GatewayBudgetDialog
      title={getTitle(effectiveBudgets)}
      description={<EditedBudgetsDescription budgets={effectiveBudgets} />}
      warning={getReplaceWarning(effectiveBudgets)}
      subject={getDialogSubject(effectiveBudgets)}
      groupScope={
        state.tab === "groups"
          ? { value: groupScope, onChange: setGroupScope }
          : undefined
      }
      spendLimit={state.spendLimit}
      saveLabel="Save changes"
      removeLabel={getRemoveLabel(state, hasDefault)}
      unavailableReason={unavailableReason}
      modelsHref={modelsHref}
      errorMessage={errorMessage}
      isSubmitting={isSubmitting}
      onSubmit={(spendLimit) =>
        onSubmit(spendLimit, state.tab === "groups" ? groupScope : undefined)
      }
      onRemove={onRemove}
    />
  );
}

function getDialogSubject(budgets: GatewayEditedBudgets) {
  if (budgets.scope === "GROUP_MEMBER_DEFAULT") return "groupMemberDefault";
  return GATEWAY_SPEND_TABS[budgets.tab].subject;
}

function EditedBudgetsDescription({
  budgets,
}: {
  budgets: GatewayEditedBudgets;
}) {
  const { subject } = GATEWAY_SPEND_TABS[budgets.tab];
  const isBulk = budgets.count > 1;
  const applies = isBulk ? "Each budget applies" : "Applies";
  const name = (
    <span className="text-foreground font-medium">
      {isBulk ? `${budgets.count} ${subject}s` : budgets.name}
    </span>
  );
  if (budgets.scope === "GROUP_MEMBER_DEFAULT") {
    return (
      <>
        {applies} to every member of {name} who does not have a custom user
        budget. Each member&apos;s spend is tracked separately.
      </>
    );
  }
  if (subject === "group") {
    return (
      <>
        {isBulk ? "Each budget caps" : "Caps"} combined gateway spend across all
        members of {name}.
      </>
    );
  }
  if (subject === "user") {
    return (
      <>
        {applies} to every gateway key of {name}, in addition to each key&apos;s
        own budget.
      </>
    );
  }
  return (
    <>
      {applies} to requests with {name}.
    </>
  );
}

function getTitle(budgets: GatewayEditedBudgets) {
  const { subject } = GATEWAY_SPEND_TABS[budgets.tab];
  return budgets.count > 1
    ? `Edit ${budgets.count} ${subject} budgets`
    : `Edit ${subject} budget`;
}

function getReplaceWarning({
  tab,
  count,
  existingBudgetCount,
}: GatewayEditedBudgets) {
  const { subject } = GATEWAY_SPEND_TABS[tab];
  if (count === 1) return undefined;
  if (existingBudgetCount === null) {
    return `Selected ${subject}s that already have a budget get this one instead.`;
  }
  if (existingBudgetCount === 0) return undefined;
  const pronoun = existingBudgetCount === 1 ? "it" : "them";
  if (existingBudgetCount === count) {
    return `All selected ${subject}s already have a budget. Saving replaces ${pronoun} with this one.`;
  }
  return `${existingBudgetCount} of the selected ${subject}s already have a budget. Saving replaces ${pronoun} with this one.`;
}

/** Removing a budget falls back to the default while one is set. */
function getRemoveLabel(budgets: GatewayEditedBudgets, hasDefault: boolean) {
  const isBulk = budgets.count > 1;
  if (!isBulk && budgets.existingBudgetCount === 0) return undefined;
  if (hasDefault) return isBulk ? "Use default budgets" : "Use default budget";
  return isBulk ? "Remove budgets" : "Remove budget";
}
