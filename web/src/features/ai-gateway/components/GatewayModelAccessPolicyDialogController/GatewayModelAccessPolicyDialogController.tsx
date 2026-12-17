import { type ReactNode } from "react";

import type { AsyncAutocompleteOption } from "@/src/components/AsyncAutocompleteInput/AsyncAutocompleteInput";
import { DialogController } from "@/src/components/design-system/DialogController/DialogController";
import { GatewayBulkTargetsDialog } from "@/src/features/ai-gateway/components/GatewayBulkTargetsDialog/GatewayBulkTargetsDialog";
import type { GatewayEveryoneOptionOverride } from "@/src/features/ai-gateway/components/GatewayTargetsInput/GatewayTargetsInput";
import {
  GatewayModelAccessPolicyFormDialog,
  type GatewayModelAccessPolicyFormValues,
} from "@/src/features/ai-gateway/components/GatewayModelAccessPolicyDialogController/components/GatewayModelAccessPolicyFormDialog/GatewayModelAccessPolicyFormDialog";
import { GATEWAY_MODEL_ACCESS_POLICY_DEFAULT_REQUEST_OPTIONS } from "@/src/features/ai-gateway/constants/gatewayModelAccessPolicies";
import { GATEWAY_DEFAULT_EVERYONE_LABEL } from "@/src/features/ai-gateway/constants/gatewayTargetConstants";
import { assignmentsToTargetOptions } from "@/src/features/ai-gateway/fns/assignmentsToTargetOptions";
import { providerReportsBilledCost } from "@/src/features/ai-gateway/fns/providerReportsBilledCost";
import { targetOptionsToAssignments } from "@/src/features/ai-gateway/fns/targetOptionsToAssignments";
import { useGatewayEnabledModels } from "@/src/features/ai-gateway/hooks/useGatewayEnabledModels";
import { useGatewayPricedModels } from "@/src/features/ai-gateway/hooks/useGatewayPricedModels";
import { useGatewayTargetPicker } from "@/src/features/ai-gateway/hooks/useGatewayTargetPicker";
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
      singleSelectedPolicyId?: string;
      initialAssignments?: GatewayModelAccessPolicyRow["assignments"];
      onAfterSave: () => void;
    };

export type GatewayModelAccessPolicyDialogControllerProps = {
  organizationId: string;
  /** ID of the organization's current Everyone (default) policy, if any. */
  defaultPolicyId?: string | null;
  children: (control: {
    openDialog: (state: ModelAccessPolicyDialogState) => void;
  }) => ReactNode;
};

/** Manages create, edit, and bulk "Set applies to" model access policy dialogs. */
export function GatewayModelAccessPolicyDialogController({
  organizationId,
  defaultPolicyId = null,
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
          defaultPolicyId={defaultPolicyId}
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

function buildEveryoneOption(
  state: ModelAccessPolicyDialogState,
  defaultPolicyId: string | null,
): GatewayEveryoneOptionOverride {
  const base: GatewayEveryoneOptionOverride = {
    label: GATEWAY_DEFAULT_EVERYONE_LABEL,
  };
  if (state.mode === "bulkTargets") {
    if (state.selectedCount > 1) {
      return {
        ...base,
        disabled: true,
        secondaryLabel: "Only one policy can be default",
      };
    }
    if (
      defaultPolicyId !== null &&
      defaultPolicyId !== state.singleSelectedPolicyId
    ) {
      return {
        ...base,
        disabled: true,
        secondaryLabel: "Already set on another policy",
      };
    }
    return base;
  }
  const editingId = state.mode === "edit" ? state.policy.id : null;
  if (defaultPolicyId !== null && defaultPolicyId !== editingId) {
    return {
      ...base,
      disabled: true,
      secondaryLabel: "Already set on another policy",
    };
  }
  return base;
}

function PolicyDialogContent({
  organizationId,
  defaultPolicyId,
  state,
  isOpen,
  closeDialog,
  createMutation,
  updateMutation,
  bulkTargetsMutation,
  invalidatePolicies,
}: {
  organizationId: string;
  defaultPolicyId: string | null;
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
  const nonBilledModels = enabledModels
    ? [
        ...new Set([
          ...enabledModels.models
            .filter((model) => !providerReportsBilledCost(model.provider))
            .map((model) => model.model),
          ...(enabledModels.virtualModels ?? []).flatMap(
            (vm) => vm.nonBilledTargetModels ?? [],
          ),
        ]),
      ]
    : [];
  const pricedModels = useGatewayPricedModels({
    organizationId,
    models: nonBilledModels,
    enabled: isOpen && needsModels && nonBilledModels.length > 0,
    silentErrorToast: true,
  });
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
        await invalidatePolicies();
        state.onAfterSave();
        closeDialog();
      } catch (error) {
        reportNonTrpcError(error, "ai-gateway-model-access-policies");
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
          allowFastMode: values.allowFastMode,
          maxReasoningLevel: values.maxReasoningLevel,
          assignments,
        });
      } else {
        await updateMutation.mutateAsync({
          orgId: organizationId,
          id: state.policy.id,
          name: values.name,
          allowedModels: values.allowedModels,
          onlyPricedModels: values.onlyPricedModels,
          allowFastMode: values.allowFastMode,
          maxReasoningLevel: values.maxReasoningLevel,
          expectedUpdatedAt: state.policy.updatedAt,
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
          ...GATEWAY_MODEL_ACCESS_POLICY_DEFAULT_REQUEST_OPTIONS,
          targets: [],
        }
      : {
          name: state.policy.name,
          allowedModels: state.policy.allowedModels,
          onlyPricedModels: state.policy.onlyPricedModels,
          allowFastMode: state.policy.allowFastMode,
          maxReasoningLevel: state.policy.maxReasoningLevel,
          targets: assignmentsToTargetOptions(state.policy.assignments, {
            everyoneLabel: GATEWAY_DEFAULT_EVERYONE_LABEL,
          }),
        };

  return (
    <GatewayModelAccessPolicyFormDialog
      mode={state.mode}
      initialValues={initialValues}
      enabledModels={enabledModels}
      pricedModels={pricedModels.pricedModels}
      targetPicker={targetPicker}
      everyoneOption={everyoneOption}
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
