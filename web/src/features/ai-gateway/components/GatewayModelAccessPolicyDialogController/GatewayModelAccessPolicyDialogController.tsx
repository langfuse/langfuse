import type { ReactNode } from "react";

import {
  GatewayAccessPolicyDialogController,
  type GatewayAccessPolicyDialogState,
} from "@/src/features/ai-gateway/components/GatewayAccessPolicyDialogController/GatewayAccessPolicyDialogController";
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
import { useInvalidateGatewayModelAccessPolicies } from "@/src/features/ai-gateway/hooks/useInvalidateGatewayModelAccessPolicies";
import type { GatewayModelAccessPolicyRow } from "@/src/features/ai-gateway/types/gatewayModelAccessPolicy";
import {
  api,
  reportNonTrpcError,
  reportTrpcErrorWithoutToast,
} from "@/src/utils/api";

const ERROR_REPORT_SCOPE = "ai-gateway-model-access-policies";

export type GatewayModelAccessPolicyDialogControllerProps = {
  organizationId: string;
  /** ID of the organization's current Everyone (default) policy, if any. */
  defaultPolicyId?: string | null;
  children: (control: {
    openDialog: (
      state: GatewayAccessPolicyDialogState<GatewayModelAccessPolicyRow>,
    ) => void;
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
    onError: (error) => reportTrpcErrorWithoutToast(error, ERROR_REPORT_SCOPE),
  });
  const updateMutation = api.aiGateway.modelAccessPolicies.update.useMutation({
    onError: (error) => reportTrpcErrorWithoutToast(error, ERROR_REPORT_SCOPE),
  });
  const bulkTargetsMutation =
    api.aiGateway.modelAccessPolicies.setAssignments.useMutation({
      onError: (error) =>
        reportTrpcErrorWithoutToast(error, ERROR_REPORT_SCOPE),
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
    <GatewayAccessPolicyDialogController<GatewayModelAccessPolicyRow>
      organizationId={organizationId}
      defaultPolicyId={defaultPolicyId}
      errorReportScope={ERROR_REPORT_SCOPE}
      isPending={isPending}
      onResetMutations={resetMutations}
      bulkTargetsMutation={bulkTargetsMutation}
      onInvalidate={invalidatePolicies}
      renderPolicyForm={({
        state,
        isOpen,
        closeDialog,
        targetPicker,
        everyoneOption,
      }) => (
        <ConnectedModelPolicyForm
          organizationId={organizationId}
          state={state}
          isOpen={isOpen}
          closeDialog={closeDialog}
          targetPicker={targetPicker}
          everyoneOption={everyoneOption}
          createMutation={createMutation}
          updateMutation={updateMutation}
          invalidatePolicies={invalidatePolicies}
        />
      )}
    >
      {children}
    </GatewayAccessPolicyDialogController>
  );
}

function ConnectedModelPolicyForm({
  organizationId,
  state,
  isOpen,
  closeDialog,
  targetPicker,
  everyoneOption,
  createMutation,
  updateMutation,
  invalidatePolicies,
}: {
  organizationId: string;
  state:
    | { mode: "create" }
    | { mode: "edit"; policy: GatewayModelAccessPolicyRow };
  isOpen: boolean;
  closeDialog: () => void;
  targetPicker: Parameters<
    typeof GatewayModelAccessPolicyFormDialog
  >[0]["targetPicker"];
  everyoneOption: Parameters<
    typeof GatewayModelAccessPolicyFormDialog
  >[0]["everyoneOption"];
  createMutation: ReturnType<
    typeof api.aiGateway.modelAccessPolicies.create.useMutation
  >;
  updateMutation: ReturnType<
    typeof api.aiGateway.modelAccessPolicies.update.useMutation
  >;
  invalidatePolicies: () => Promise<void>;
}) {
  const enabledModels = useGatewayEnabledModels(organizationId, {
    enabled: isOpen,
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
    enabled: isOpen && nonBilledModels.length > 0,
    silentErrorToast: true,
  });

  const handleSubmit = async (values: GatewayModelAccessPolicyFormValues) => {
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
      reportNonTrpcError(error, ERROR_REPORT_SCOPE);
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
      onSubmit={handleSubmit}
    />
  );
}
