import type { ReactNode } from "react";

import {
  GatewayAccessPolicyDialogController,
  type GatewayAccessPolicyDialogState,
} from "@/src/features/ai-gateway/components/GatewayAccessPolicyDialogController/GatewayAccessPolicyDialogController";
import {
  GatewayMcpAccessPolicyFormDialog,
  type GatewayMcpAccessPolicyFormValues,
} from "@/src/features/ai-gateway/components/GatewayMcpAccessPolicyDialogController/components/GatewayMcpAccessPolicyFormDialog/GatewayMcpAccessPolicyFormDialog";
import { GATEWAY_DEFAULT_EVERYONE_LABEL } from "@/src/features/ai-gateway/constants/gatewayTargetConstants";
import { assignmentsToTargetOptions } from "@/src/features/ai-gateway/fns/assignmentsToTargetOptions";
import { targetOptionsToAssignments } from "@/src/features/ai-gateway/fns/targetOptionsToAssignments";
import type { GatewayMcpAccessPolicyRow } from "@/src/features/ai-gateway/types/gatewayMcpAccessPolicy";
import {
  api,
  reportNonTrpcError,
  reportTrpcErrorWithoutToast,
} from "@/src/utils/api";

const ERROR_REPORT_SCOPE = "ai-gateway-mcp-access-policies";

export type GatewayMcpAccessPolicyDialogControllerProps = {
  organizationId: string;
  defaultPolicyId?: string | null;
  children: (control: {
    openDialog: (
      state: GatewayAccessPolicyDialogState<GatewayMcpAccessPolicyRow>,
    ) => void;
  }) => ReactNode;
};

/** Manages create, edit, and bulk "Set applies to" MCP access policy dialogs. */
export function GatewayMcpAccessPolicyDialogController({
  organizationId,
  defaultPolicyId = null,
  children,
}: GatewayMcpAccessPolicyDialogControllerProps) {
  const utils = api.useUtils();
  const invalidatePolicies = () =>
    utils.aiGateway.mcpAccessPolicies.list.invalidate({
      orgId: organizationId,
    });

  const createMutation = api.aiGateway.mcpAccessPolicies.create.useMutation({
    onError: (error) => reportTrpcErrorWithoutToast(error, ERROR_REPORT_SCOPE),
  });
  const updateMutation = api.aiGateway.mcpAccessPolicies.update.useMutation({
    onError: (error) => reportTrpcErrorWithoutToast(error, ERROR_REPORT_SCOPE),
  });
  const bulkTargetsMutation =
    api.aiGateway.mcpAccessPolicies.setAssignments.useMutation({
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
    <GatewayAccessPolicyDialogController<GatewayMcpAccessPolicyRow>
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
        <ConnectedMcpPolicyForm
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

function ConnectedMcpPolicyForm({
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
    | { mode: "edit"; policy: GatewayMcpAccessPolicyRow };
  isOpen: boolean;
  closeDialog: () => void;
  targetPicker: Parameters<
    typeof GatewayMcpAccessPolicyFormDialog
  >[0]["targetPicker"];
  everyoneOption: Parameters<
    typeof GatewayMcpAccessPolicyFormDialog
  >[0]["everyoneOption"];
  createMutation: ReturnType<
    typeof api.aiGateway.mcpAccessPolicies.create.useMutation
  >;
  updateMutation: ReturnType<
    typeof api.aiGateway.mcpAccessPolicies.update.useMutation
  >;
  invalidatePolicies: () => Promise<void>;
}) {
  const catalogQuery = api.aiGateway.mcpAccessPolicies.listCatalog.useQuery(
    { orgId: organizationId },
    { enabled: Boolean(organizationId) && isOpen, staleTime: 60_000 },
  );

  const handleSubmit = async (values: GatewayMcpAccessPolicyFormValues) => {
    const assignments = targetOptionsToAssignments(values.targets);
    try {
      if (state.mode === "create") {
        await createMutation.mutateAsync({
          orgId: organizationId,
          name: values.name,
          patterns: values.patterns,
          readOnlyOnly: values.readOnlyOnly,
          assignments,
        });
      } else {
        await updateMutation.mutateAsync({
          orgId: organizationId,
          id: state.policy.id,
          name: values.name,
          patterns: values.patterns,
          readOnlyOnly: values.readOnlyOnly,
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

  const initialValues: GatewayMcpAccessPolicyFormValues =
    state.mode === "create"
      ? { name: "", patterns: [], readOnlyOnly: false, targets: [] }
      : {
          name: state.policy.name,
          patterns: state.policy.patterns,
          readOnlyOnly: state.policy.readOnlyOnly,
          targets: assignmentsToTargetOptions(state.policy.assignments, {
            everyoneLabel: GATEWAY_DEFAULT_EVERYONE_LABEL,
          }),
        };

  return (
    <GatewayMcpAccessPolicyFormDialog
      mode={state.mode}
      initialValues={initialValues}
      catalog={catalogQuery.data}
      isCatalogLoading={catalogQuery.isPending}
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
