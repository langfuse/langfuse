import type { ReactNode } from "react";

import type { AsyncAutocompleteOption } from "@/src/components/AsyncAutocompleteInput/AsyncAutocompleteInput";
import { DialogController } from "@/src/components/design-system/DialogController/DialogController";
import { GatewayBulkTargetsDialog } from "@/src/features/ai-gateway/components/GatewayBulkTargetsDialog/GatewayBulkTargetsDialog";
import type {
  GatewayEveryoneOptionOverride,
  GatewayTargetPicker,
} from "@/src/features/ai-gateway/components/GatewayTargetsInput/GatewayTargetsInput";
import { GATEWAY_DEFAULT_EVERYONE_LABEL } from "@/src/features/ai-gateway/constants/gatewayTargetConstants";
import { assignmentsToTargetOptions } from "@/src/features/ai-gateway/fns/assignmentsToTargetOptions";
import { buildGatewaySingleDefaultEveryoneOption } from "@/src/features/ai-gateway/fns/buildGatewaySingleDefaultEveryoneOption";
import { targetOptionsToAssignments } from "@/src/features/ai-gateway/fns/targetOptionsToAssignments";
import { useGatewayTargetPicker } from "@/src/features/ai-gateway/hooks/useGatewayTargetPicker";
import type {
  GatewayTargetAssignment,
  GatewayTargetAssignmentInput,
} from "@/src/features/ai-gateway/types/gatewayTargetAssignment";
import { reportNonTrpcError } from "@/src/utils/api";

export type GatewayAccessPolicyBulkTarget =
  | { type: "ids"; ids: string[] }
  | { type: "matching"; searchQuery?: string };

export type GatewayAccessPolicyDialogState<
  TRow extends { id: string; assignments: GatewayTargetAssignment[] },
> =
  | { mode: "create" }
  | { mode: "edit"; policy: TRow }
  | {
      mode: "bulkTargets";
      target: GatewayAccessPolicyBulkTarget;
      selectedCount: number;
      singleSelectedPolicyId?: string;
      initialAssignments?: GatewayTargetAssignment[];
      onAfterSave: () => void;
    };

export type GatewayAccessPolicyDialogControllerProps<
  TRow extends { id: string; assignments: GatewayTargetAssignment[] },
> = {
  organizationId: string;
  defaultPolicyId?: string | null;
  errorReportScope: string;
  isPending: boolean;
  onResetMutations: () => void;
  bulkTargetsMutation: {
    isPending: boolean;
    error: { message: string } | null;
    mutateAsync: (input: {
      orgId: string;
      target: GatewayAccessPolicyBulkTarget;
      assignments: GatewayTargetAssignmentInput[];
    }) => Promise<unknown>;
  };
  onInvalidate: () => Promise<void>;
  renderPolicyForm: (params: {
    state: { mode: "create" } | { mode: "edit"; policy: TRow };
    isOpen: boolean;
    closeDialog: () => void;
    targetPicker: GatewayTargetPicker;
    everyoneOption: GatewayEveryoneOptionOverride;
  }) => ReactNode;
  children: (control: {
    openDialog: (state: GatewayAccessPolicyDialogState<TRow>) => void;
  }) => ReactNode;
};

/** Shared dialog lifecycle, Everyone-option guard, and bulk "Applies to" handler for gateway access policies. */
export function GatewayAccessPolicyDialogController<
  TRow extends { id: string; assignments: GatewayTargetAssignment[] },
>({
  organizationId,
  defaultPolicyId = null,
  errorReportScope,
  isPending,
  onResetMutations,
  bulkTargetsMutation,
  onInvalidate,
  renderPolicyForm,
  children,
}: GatewayAccessPolicyDialogControllerProps<TRow>) {
  return (
    <DialogController<GatewayAccessPolicyDialogState<TRow>>
      onBeforeClose={() => !isPending}
      onDismiss={onResetMutations}
      renderDialog={({ state, isOpen, closeDialog }) => (
        <DialogContent
          organizationId={organizationId}
          defaultPolicyId={defaultPolicyId}
          errorReportScope={errorReportScope}
          state={state}
          isOpen={isOpen}
          closeDialog={closeDialog}
          bulkTargetsMutation={bulkTargetsMutation}
          onInvalidate={onInvalidate}
          renderPolicyForm={renderPolicyForm}
        />
      )}
    >
      {({ openDialog }) => children({ openDialog })}
    </DialogController>
  );
}

function DialogContent<
  TRow extends { id: string; assignments: GatewayTargetAssignment[] },
>({
  organizationId,
  defaultPolicyId,
  errorReportScope,
  state,
  isOpen,
  closeDialog,
  bulkTargetsMutation,
  onInvalidate,
  renderPolicyForm,
}: {
  organizationId: string;
  defaultPolicyId: string | null;
  errorReportScope: string;
  state: GatewayAccessPolicyDialogState<TRow>;
  isOpen: boolean;
  closeDialog: () => void;
  bulkTargetsMutation: GatewayAccessPolicyDialogControllerProps<TRow>["bulkTargetsMutation"];
  onInvalidate: () => Promise<void>;
  renderPolicyForm: GatewayAccessPolicyDialogControllerProps<TRow>["renderPolicyForm"];
}) {
  const targetPicker = useGatewayTargetPicker(organizationId, isOpen);
  const everyoneOption = buildEveryoneOption(state, defaultPolicyId);

  if (state.mode === "bulkTargets") {
    const handleBulkSubmit = async (targets: AsyncAutocompleteOption[]) => {
      const assignments = targetOptionsToAssignments(targets);
      try {
        await bulkTargetsMutation.mutateAsync({
          orgId: organizationId,
          target: state.target,
          assignments,
        });
        await onInvalidate();
        state.onAfterSave();
        closeDialog();
      } catch (error) {
        reportNonTrpcError(error, errorReportScope);
      }
    };

    return (
      <GatewayBulkTargetsDialog
        selectedCount={state.selectedCount}
        initialTargets={
          state.initialAssignments
            ? assignmentsToTargetOptions(state.initialAssignments, {
                everyoneLabel: GATEWAY_DEFAULT_EVERYONE_LABEL,
              })
            : []
        }
        targetPicker={targetPicker}
        everyoneOption={everyoneOption}
        subjectSingular="policy"
        subjectPlural="policies"
        isSubmitting={bulkTargetsMutation.isPending}
        errorMessage={bulkTargetsMutation.error?.message ?? null}
        onSubmit={handleBulkSubmit}
      />
    );
  }

  return renderPolicyForm({
    state,
    isOpen,
    closeDialog,
    targetPicker,
    everyoneOption,
  });
}

function buildEveryoneOption<
  TRow extends { id: string; assignments: GatewayTargetAssignment[] },
>(state: GatewayAccessPolicyDialogState<TRow>, defaultPolicyId: string | null) {
  if (state.mode === "bulkTargets") {
    return buildGatewaySingleDefaultEveryoneOption(
      {
        mode: "bulkTargets",
        selectedCount: state.selectedCount,
        singleSelectedPolicyId: state.singleSelectedPolicyId,
      },
      defaultPolicyId,
    );
  }
  if (state.mode === "edit") {
    return buildGatewaySingleDefaultEveryoneOption(
      { mode: "edit", policyId: state.policy.id },
      defaultPolicyId,
    );
  }
  return buildGatewaySingleDefaultEveryoneOption(
    { mode: "create" },
    defaultPolicyId,
  );
}
