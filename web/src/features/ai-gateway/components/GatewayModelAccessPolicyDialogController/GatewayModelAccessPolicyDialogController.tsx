import { type ReactNode } from "react";

import type { AsyncAutocompleteOption } from "@/src/components/AsyncAutocompleteInput/AsyncAutocompleteInput";
import { DialogController } from "@/src/components/design-system/DialogController/DialogController";
import { GatewayBulkGuardrailTargetsDialog } from "@/src/features/ai-gateway/components/GatewayBulkGuardrailTargetsDialog/GatewayBulkGuardrailTargetsDialog";
import {
  GatewayModelAccessPolicyFormDialog,
  type GatewayModelAccessPolicyFormValues,
} from "@/src/features/ai-gateway/components/GatewayModelAccessPolicyDialogController/components/GatewayModelAccessPolicyFormDialog/GatewayModelAccessPolicyFormDialog";
import { assignmentsToTargetOptions } from "@/src/features/ai-gateway/fns/assignmentsToTargetOptions";
import { targetOptionsToAssignments } from "@/src/features/ai-gateway/fns/targetOptionsToAssignments";
import { useGatewayEnabledModels } from "@/src/features/ai-gateway/hooks/useGatewayEnabledModels";
import { useGatewayGuardrailTargetPicker } from "@/src/features/ai-gateway/hooks/useGatewayGuardrailTargetPicker";
import { useInvalidateGatewayModelAccessPolicies } from "@/src/features/ai-gateway/hooks/useInvalidateGatewayModelAccessPolicies";
import type { GatewayModelAccessPolicyRow } from "@/src/features/ai-gateway/types/gatewayModelAccessPolicy";
import {
  api,
  reportNonTrpcError,
  reportTrpcErrorWithoutToast,
  type RouterInputs,
} from "@/src/utils/api";

type BulkTargetsInput =
  RouterInputs["aiGateway"]["modelAccessPolicies"]["setAssignments"]["target"];

export type ModelAccessPolicyDialogState =
  | { mode: "create" }
  | { mode: "edit"; policy: GatewayModelAccessPolicyRow }
  | {
      mode: "bulkTargets";
      target: BulkTargetsInput;
      selectedCount: number;
      initialAssignments?: GatewayModelAccessPolicyRow["assignments"];
      onAfterSave: () => void;
    };

export type GatewayModelAccessPolicyDialogControllerProps = {
  organizationId: string;
  children: (control: {
    openDialog: (state: ModelAccessPolicyDialogState) => void;
  }) => ReactNode;
};

/** Manages create, edit, and bulk "Set applies to" model access policy dialogs. */
export function GatewayModelAccessPolicyDialogController({
  organizationId,
  children,
}: GatewayModelAccessPolicyDialogControllerProps) {
  const invalidatePolicies =
    useInvalidateGatewayModelAccessPolicies(organizationId);
  const createMutation = api.aiGateway.modelAccessPolicies.create.useMutation({
    onError: (error) =>
      reportTrpcErrorWithoutToast(error, "ai-gateway-model-access-policies"),
  });
  const updateMutation = api.aiGateway.modelAccessPolicies.update.useMutation({
    onError: (error) =>
      reportTrpcErrorWithoutToast(error, "ai-gateway-model-access-policies"),
  });
  const bulkTargetsMutation =
    api.aiGateway.modelAccessPolicies.setAssignments.useMutation({
      onError: (error) =>
        reportTrpcErrorWithoutToast(error, "ai-gateway-model-access-policies"),
    });

  const isPending =
    createMutation.isPending ||
    updateMutation.isPending ||
    bulkTargetsMutation.isPending;

  const resetMutations = () => {
    if (createMutation.status !== "idle") createMutation.reset();
    if (updateMutation.status !== "idle") updateMutation.reset();
    if (bulkTargetsMutation.status !== "idle") bulkTargetsMutation.reset();
  };

  return (
    <DialogController<ModelAccessPolicyDialogState>
      onBeforeClose={() => !isPending}
      onDismiss={resetMutations}
      renderDialog={({ state, isOpen, closeDialog }) => (
        <PolicyDialogContent
          organizationId={organizationId}
          state={state}
          isOpen={isOpen}
          closeDialog={closeDialog}
          createMutation={createMutation}
          updateMutation={updateMutation}
          bulkTargetsMutation={bulkTargetsMutation}
          invalidatePolicies={invalidatePolicies}
        />
      )}
    >
      {({ openDialog }) => children({ openDialog })}
    </DialogController>
  );
}

function PolicyDialogContent({
  organizationId,
  state,
  isOpen,
  closeDialog,
  createMutation,
  updateMutation,
  bulkTargetsMutation,
  invalidatePolicies,
}: {
  organizationId: string;
  state: ModelAccessPolicyDialogState;
  isOpen: boolean;
  closeDialog: () => void;
  createMutation: ReturnType<
    typeof api.aiGateway.modelAccessPolicies.create.useMutation
  >;
  updateMutation: ReturnType<
    typeof api.aiGateway.modelAccessPolicies.update.useMutation
  >;
  bulkTargetsMutation: ReturnType<
    typeof api.aiGateway.modelAccessPolicies.setAssignments.useMutation
  >;
  invalidatePolicies: () => Promise<void>;
}) {
  const needsModels = state.mode !== "bulkTargets";
  const enabledModels = useGatewayEnabledModels(organizationId, {
    enabled: isOpen && needsModels,
  });
  const targetPicker = useGatewayGuardrailTargetPicker(organizationId, isOpen);

  if (state.mode === "bulkTargets") {
    const handleBulkSubmit = async (targets: AsyncAutocompleteOption[]) => {
      const assignments = targetOptionsToAssignments(targets);
      try {
        await bulkTargetsMutation.mutateAsync({
          orgId: organizationId,
          target: state.target,
          assignments,
        });
        await invalidatePolicies();
        state.onAfterSave();
        closeDialog();
      } catch (error) {
        reportNonTrpcError(error, "ai-gateway-model-access-policies");
      }
    };

    return (
      <GatewayBulkGuardrailTargetsDialog
        selectedCount={state.selectedCount}
        initialTargets={
          state.initialAssignments
            ? assignmentsToTargetOptions(state.initialAssignments)
            : []
        }
        targetPicker={targetPicker}
        subjectSingular="policy"
        subjectPlural="policies"
        isSubmitting={bulkTargetsMutation.isPending}
        errorMessage={bulkTargetsMutation.error?.message ?? null}
        onSubmit={handleBulkSubmit}
      />
    );
  }

  const handleFormSubmit = async (
    values: GatewayModelAccessPolicyFormValues,
  ) => {
    const assignments = targetOptionsToAssignments(values.targets);
    try {
      if (state.mode === "create") {
        await createMutation.mutateAsync({
          orgId: organizationId,
          name: values.name,
          allowedModels: values.allowedModels,
          onlyPricedModels: values.onlyPricedModels,
          assignments,
        });
      } else {
        await updateMutation.mutateAsync({
          orgId: organizationId,
          id: state.policy.id,
          name: values.name,
          allowedModels: values.allowedModels,
          onlyPricedModels: values.onlyPricedModels,
          assignments,
        });
      }
      await invalidatePolicies();
      closeDialog();
    } catch (error) {
      reportNonTrpcError(error, "ai-gateway-model-access-policies");
    }
  };

  const initialValues: GatewayModelAccessPolicyFormValues =
    state.mode === "create"
      ? {
          name: "",
          allowedModels: [],
          onlyPricedModels: false,
          targets: [],
        }
      : {
          name: state.policy.name,
          allowedModels: state.policy.allowedModels,
          onlyPricedModels: state.policy.onlyPricedModels,
          targets: assignmentsToTargetOptions(state.policy.assignments),
        };

  return (
    <GatewayModelAccessPolicyFormDialog
      mode={state.mode}
      initialValues={initialValues}
      enabledModels={enabledModels}
      targetPicker={targetPicker}
      isSubmitting={
        state.mode === "create"
          ? createMutation.isPending
          : updateMutation.isPending
      }
      errorMessage={
        (state.mode === "create"
          ? createMutation.error?.message
          : updateMutation.error?.message) ?? null
      }
      onSubmit={handleFormSubmit}
    />
  );
}
