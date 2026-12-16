import { type ReactNode } from "react";

import { DialogController } from "@/src/components/design-system/DialogController/DialogController";
import { GatewayPolicyBulkTargetsDialog } from "@/src/features/ai-gateway/components/GatewayPolicyBulkTargetsDialog/GatewayPolicyBulkTargetsDialog";
import {
  GatewayRateLimitFormDialog,
  type GatewayRateLimitFormValues,
} from "@/src/features/ai-gateway/components/GatewayRateLimitDialogController/components/GatewayRateLimitFormDialog/GatewayRateLimitFormDialog";
import { GATEWAY_RATE_LIMIT_DEFAULT_RPM } from "@/src/features/ai-gateway/constants/gatewayRateLimits";
import {
  GATEWAY_DEFAULT_EVERYONE_LABEL,
  GATEWAY_DEFAULT_EVERYONE_OPTION,
  GATEWAY_DEFAULT_EVERYONE_TARGET,
} from "@/src/features/ai-gateway/constants/gatewayTargetConstants";
import { assignmentsToTargetOptions } from "@/src/features/ai-gateway/fns/assignmentsToTargetOptions";
import { targetOptionsToAssignments } from "@/src/features/ai-gateway/fns/targetOptionsToAssignments";
import { useGatewayEnabledModels } from "@/src/features/ai-gateway/hooks/useGatewayEnabledModels";
import { useGatewayTargetPicker } from "@/src/features/ai-gateway/hooks/useGatewayTargetPicker";
import { useInvalidateGatewayRateLimits } from "@/src/features/ai-gateway/hooks/useInvalidateGatewayRateLimits";
import type { GatewayRateLimitRow } from "@/src/features/ai-gateway/types/gatewayRateLimit";
import type { GatewayTargetAssignmentInput } from "@/src/features/ai-gateway/types/gatewayTargetAssignment";
import {
  api,
  reportNonTrpcError,
  reportTrpcErrorWithoutToast,
  type RouterInputs,
} from "@/src/utils/api";

const RATE_LIMIT_ERROR_SCOPE = "ai-gateway-rate-limits";

type BulkTargetsInput =
  RouterInputs["aiGateway"]["rateLimits"]["setAssignments"]["target"];

export type RateLimitDialogState =
  | { mode: "create" }
  | { mode: "edit"; rateLimit: GatewayRateLimitRow }
  | {
      mode: "bulkTargets";
      target: BulkTargetsInput;
      selectedCount: number;
      initialAssignments?: GatewayRateLimitRow["assignments"];
      onAfterSave: () => void;
    };

export type GatewayRateLimitDialogControllerProps = {
  organizationId: string;
  children: (control: {
    openDialog: (state: RateLimitDialogState) => void;
  }) => ReactNode;
};

/** Manages create, edit, and bulk "Set applies to" rate limit dialogs. */
export function GatewayRateLimitDialogController({
  organizationId,
  children,
}: GatewayRateLimitDialogControllerProps) {
  const invalidateRateLimits = useInvalidateGatewayRateLimits(organizationId);
  const createMutation = api.aiGateway.rateLimits.create.useMutation({
    onError: (error) =>
      reportTrpcErrorWithoutToast(error, RATE_LIMIT_ERROR_SCOPE),
  });
  const updateMutation = api.aiGateway.rateLimits.update.useMutation({
    onError: (error) =>
      reportTrpcErrorWithoutToast(error, RATE_LIMIT_ERROR_SCOPE),
  });
  const bulkTargetsMutation =
    api.aiGateway.rateLimits.setAssignments.useMutation({
      onError: (error) =>
        reportTrpcErrorWithoutToast(error, RATE_LIMIT_ERROR_SCOPE),
    });

  const isPending =
    createMutation.isPending ||
    updateMutation.isPending ||
    bulkTargetsMutation.isPending;

  const canCloseDialog = () => !isPending;

  const resetMutations = () => {
    if (createMutation.status !== "idle") createMutation.reset();
    if (updateMutation.status !== "idle") updateMutation.reset();
    if (bulkTargetsMutation.status !== "idle") bulkTargetsMutation.reset();
  };

  const handleSaveBulkTargets = (
    target: BulkTargetsInput,
    assignments: GatewayTargetAssignmentInput[],
  ) =>
    bulkTargetsMutation.mutateAsync({
      orgId: organizationId,
      target,
      assignments,
    });

  return (
    <DialogController<RateLimitDialogState>
      onBeforeClose={canCloseDialog}
      onDismiss={resetMutations}
      renderDialog={({ state, isOpen, closeDialog }) =>
        state.mode === "bulkTargets" ? (
          <GatewayPolicyBulkTargetsDialog
            organizationId={organizationId}
            isOpen={isOpen}
            target={state.target}
            selectedCount={state.selectedCount}
            initialAssignments={state.initialAssignments}
            everyoneOption={GATEWAY_DEFAULT_EVERYONE_OPTION}
            subjectSingular="rate limit"
            subjectPlural="rate limits"
            isSubmitting={bulkTargetsMutation.isPending}
            errorMessage={bulkTargetsMutation.error?.message ?? null}
            errorReportScope={RATE_LIMIT_ERROR_SCOPE}
            onSave={handleSaveBulkTargets}
            onInvalidate={invalidateRateLimits}
            onAfterSave={state.onAfterSave}
            onClose={closeDialog}
          />
        ) : (
          <RateLimitDialogContent
            organizationId={organizationId}
            state={state}
            isOpen={isOpen}
            closeDialog={closeDialog}
            createMutation={createMutation}
            updateMutation={updateMutation}
            invalidateRateLimits={invalidateRateLimits}
          />
        )
      }
    >
      {({ openDialog }) => children({ openDialog })}
    </DialogController>
  );
}

function RateLimitDialogContent({
  organizationId,
  state,
  isOpen,
  closeDialog,
  createMutation,
  updateMutation,
  invalidateRateLimits,
}: {
  organizationId: string;
  state: Exclude<RateLimitDialogState, { mode: "bulkTargets" }>;
  isOpen: boolean;
  closeDialog: () => void;
  createMutation: ReturnType<
    typeof api.aiGateway.rateLimits.create.useMutation
  >;
  updateMutation: ReturnType<
    typeof api.aiGateway.rateLimits.update.useMutation
  >;
  invalidateRateLimits: () => Promise<void>;
}) {
  const enabledModels = useGatewayEnabledModels(organizationId, {
    enabled: isOpen,
  });
  const targetPicker = useGatewayTargetPicker(organizationId, isOpen);

  const handleFormSubmit = async (values: GatewayRateLimitFormValues) => {
    const writeFields = {
      orgId: organizationId,
      name: values.name,
      requestsPerMinute: values.requestsPerMinute,
      modelPatterns: values.modelPatterns,
      callerScope: values.callerScope,
      modelScope: values.modelScope,
      assignments: targetOptionsToAssignments(values.targets),
    };
    try {
      if (state.mode === "create") {
        await createMutation.mutateAsync(writeFields);
      } else {
        await updateMutation.mutateAsync({
          ...writeFields,
          id: state.rateLimit.id,
          expectedUpdatedAt: state.rateLimit.updatedAt,
        });
      }
      await invalidateRateLimits();
      closeDialog();
    } catch (error) {
      reportNonTrpcError(error, RATE_LIMIT_ERROR_SCOPE);
    }
  };

  const initialValues: GatewayRateLimitFormValues =
    state.mode === "create"
      ? {
          name: "",
          requestsPerMinute: GATEWAY_RATE_LIMIT_DEFAULT_RPM,
          modelPatterns: [],
          callerScope: "per_api_key",
          modelScope: "per_model",
          targets: [GATEWAY_DEFAULT_EVERYONE_TARGET],
        }
      : {
          name: state.rateLimit.name,
          requestsPerMinute: state.rateLimit.requestsPerMinute,
          modelPatterns: state.rateLimit.modelPatterns,
          callerScope: state.rateLimit.callerScope,
          modelScope: state.rateLimit.modelScope,
          targets: assignmentsToTargetOptions(state.rateLimit.assignments, {
            everyoneLabel: GATEWAY_DEFAULT_EVERYONE_LABEL,
          }),
        };

  return (
    <GatewayRateLimitFormDialog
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
