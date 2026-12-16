import type { ReactNode } from "react";

import type { AsyncAutocompleteOption } from "@/src/components/AsyncAutocompleteInput/AsyncAutocompleteInput";
import { DialogController } from "@/src/components/design-system/DialogController/DialogController";
import { GatewayBulkTargetsDialog } from "@/src/features/ai-gateway/components/GatewayBulkTargetsDialog/GatewayBulkTargetsDialog";
import {
  GatewayMcpAccessPolicyFormDialog,
  type GatewayMcpAccessPolicyFormValues,
} from "@/src/features/ai-gateway/components/GatewayMcpAccessPolicyDialogController/components/GatewayMcpAccessPolicyFormDialog/GatewayMcpAccessPolicyFormDialog";
import { GATEWAY_DEFAULT_EVERYONE_LABEL } from "@/src/features/ai-gateway/constants/gatewayTargetConstants";
import { assignmentsToTargetOptions } from "@/src/features/ai-gateway/fns/assignmentsToTargetOptions";
import { buildGatewaySingleDefaultEveryoneOption } from "@/src/features/ai-gateway/fns/buildGatewaySingleDefaultEveryoneOption";
import { targetOptionsToAssignments } from "@/src/features/ai-gateway/fns/targetOptionsToAssignments";
import { useGatewayMcpAccessCatalog } from "@/src/features/ai-gateway/hooks/useGatewayMcpAccessCatalog";
import { useGatewayTargetPicker } from "@/src/features/ai-gateway/hooks/useGatewayTargetPicker";
import { useInvalidateGatewayMcpAccessPolicies } from "@/src/features/ai-gateway/hooks/useInvalidateGatewayMcpAccessPolicies";
import type { GatewayMcpAccessPolicyRow } from "@/src/features/ai-gateway/types/gatewayMcpAccessPolicy";
import {
  api,
  reportNonTrpcError,
  reportTrpcErrorWithoutToast,
  type RouterInputs,
} from "@/src/utils/api";

type BulkTargetsInput =
  RouterInputs["aiGateway"]["mcpAccessPolicies"]["setAssignments"]["target"];

export type McpAccessPolicyDialogState =
  | { mode: "create" }
  | { mode: "edit"; policy: GatewayMcpAccessPolicyRow }
  | {
      mode: "bulkTargets";
      target: BulkTargetsInput;
      selectedCount: number;
      singleSelectedPolicyId?: string;
      initialAssignments?: GatewayMcpAccessPolicyRow["assignments"];
      onAfterSave: () => void;
    };

export type GatewayMcpAccessPolicyDialogControllerProps = {
  organizationId: string;
  /** ID of the organization's current Everyone (default) MCP policy, if any. */
  defaultPolicyId?: string | null;
  children: (control: {
    openDialog: (state: McpAccessPolicyDialogState) => void;
  }) => ReactNode;
};

/** Manages create, edit, and bulk "Set applies to" MCP access policy dialogs. */
export function GatewayMcpAccessPolicyDialogController({
  organizationId,
  defaultPolicyId = null,
  children,
}: GatewayMcpAccessPolicyDialogControllerProps) {
  const invalidatePolicies =
    useInvalidateGatewayMcpAccessPolicies(organizationId);
  const createMutation = api.aiGateway.mcpAccessPolicies.create.useMutation({
    onError: (error) =>
      reportTrpcErrorWithoutToast(error, "ai-gateway-mcp-access-policies"),
  });
  const updateMutation = api.aiGateway.mcpAccessPolicies.update.useMutation({
    onError: (error) =>
      reportTrpcErrorWithoutToast(error, "ai-gateway-mcp-access-policies"),
  });
  const bulkTargetsMutation =
    api.aiGateway.mcpAccessPolicies.setAssignments.useMutation({
      onError: (error) =>
        reportTrpcErrorWithoutToast(error, "ai-gateway-mcp-access-policies"),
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
    <DialogController<McpAccessPolicyDialogState>
      onBeforeClose={() => !isPending}
      onDismiss={resetMutations}
      renderDialog={({ state, isOpen, closeDialog }) => (
        <McpPolicyDialogContent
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

function McpPolicyDialogContent({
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
  state: McpAccessPolicyDialogState;
  isOpen: boolean;
  closeDialog: () => void;
  createMutation: ReturnType<
    typeof api.aiGateway.mcpAccessPolicies.create.useMutation
  >;
  updateMutation: ReturnType<
    typeof api.aiGateway.mcpAccessPolicies.update.useMutation
  >;
  bulkTargetsMutation: ReturnType<
    typeof api.aiGateway.mcpAccessPolicies.setAssignments.useMutation
  >;
  invalidatePolicies: () => Promise<void>;
}) {
  const needsCatalog = state.mode !== "bulkTargets";
  const catalogQuery = useGatewayMcpAccessCatalog(organizationId, {
    enabled: isOpen && needsCatalog,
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
        reportNonTrpcError(error, "ai-gateway-mcp-access-policies");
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

  const handleFormSubmit = async (values: GatewayMcpAccessPolicyFormValues) => {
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
      reportNonTrpcError(error, "ai-gateway-mcp-access-policies");
    }
  };

  const initialValues: GatewayMcpAccessPolicyFormValues =
    state.mode === "create"
      ? {
          name: "",
          patterns: [],
          readOnlyOnly: false,
          targets: [],
        }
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
      onSubmit={handleFormSubmit}
    />
  );
}

function buildEveryoneOption(
  state: McpAccessPolicyDialogState,
  defaultPolicyId: string | null,
) {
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
