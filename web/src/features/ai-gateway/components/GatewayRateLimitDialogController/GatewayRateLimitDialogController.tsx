import { type ReactNode } from "react";

import type { AsyncAutocompleteOption } from "@/src/components/AsyncAutocompleteInput/AsyncAutocompleteInput";
import { DialogController } from "@/src/components/design-system/DialogController/DialogController";
import { GatewayBulkTargetsDialog } from "@/src/features/ai-gateway/components/GatewayBulkTargetsDialog/GatewayBulkTargetsDialog";
import {
  GatewayRateLimitFormDialog,
  type GatewayRateLimitFormValues,
} from "@/src/features/ai-gateway/components/GatewayRateLimitDialogController/components/GatewayRateLimitFormDialog/GatewayRateLimitFormDialog";
import {
  GATEWAY_RATE_LIMIT_DEFAULT_RPM,
  GATEWAY_RATE_LIMIT_EVERYONE_LABEL,
} from "@/src/features/ai-gateway/constants/gatewayRateLimits";
import { EVERYONE_TARGET_OPTION } from "@/src/features/ai-gateway/constants/gatewayTargetConstants";
import { assignmentsToTargetOptions } from "@/src/features/ai-gateway/fns/assignmentsToTargetOptions";
import { targetOptionsToAssignments } from "@/src/features/ai-gateway/fns/targetOptionsToAssignments";
import { useGatewayEnabledModels } from "@/src/features/ai-gateway/hooks/useGatewayEnabledModels";
import { useGatewayTargetPicker } from "@/src/features/ai-gateway/hooks/useGatewayTargetPicker";
import { useInvalidateGatewayRateLimits } from "@/src/features/ai-gateway/hooks/useInvalidateGatewayRateLimits";
import type { GatewayRateLimitRow } from "@/src/features/ai-gateway/types/gatewayRateLimit";
import {
  api,
  reportNonTrpcError,
  reportTrpcErrorWithoutToast,
  type RouterInputs,
} from "@/src/utils/api";

const DEFAULT_EVERYONE_TARGET: AsyncAutocompleteOption = {
  ...EVERYONE_TARGET_OPTION,
  label: GATEWAY_RATE_LIMIT_EVERYONE_LABEL,
};

const EVERYONE_OPTION = { label: GATEWAY_RATE_LIMIT_EVERYONE_LABEL };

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
      reportTrpcErrorWithoutToast(error, "ai-gateway-rate-limits"),
  });
  const updateMutation = api.aiGateway.rateLimits.update.useMutation({
    onError: (error) =>
      reportTrpcErrorWithoutToast(error, "ai-gateway-rate-limits"),
  });
  const bulkTargetsMutation =
    api.aiGateway.rateLimits.setAssignments.useMutation({
      onError: (error) =>
        reportTrpcErrorWithoutToast(error, "ai-gateway-rate-limits"),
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
    <DialogController<RateLimitDialogState>
      onBeforeClose={() => !isPending}
      onDismiss={resetMutations}
      renderDialog={({ state, isOpen, closeDialog }) => (
        <RateLimitDialogContent
          organizationId={organizationId}
          state={state}
          isOpen={isOpen}
          closeDialog={closeDialog}
          createMutation={createMutation}
          updateMutation={updateMutation}
          bulkTargetsMutation={bulkTargetsMutation}
          invalidateRateLimits={invalidateRateLimits}
        />
      )}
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
  bulkTargetsMutation,
  invalidateRateLimits,
}: {
  organizationId: string;
  state: RateLimitDialogState;
  isOpen: boolean;
  closeDialog: () => void;
  createMutation: ReturnType<
    typeof api.aiGateway.rateLimits.create.useMutation
  >;
  updateMutation: ReturnType<
    typeof api.aiGateway.rateLimits.update.useMutation
  >;
  bulkTargetsMutation: ReturnType<
    typeof api.aiGateway.rateLimits.setAssignments.useMutation
  >;
  invalidateRateLimits: () => Promise<void>;
}) {
  const needsModels = state.mode !== "bulkTargets";
  const enabledModels = useGatewayEnabledModels(organizationId, {
    enabled: isOpen && needsModels,
  });
  const targetPicker = useGatewayTargetPicker(organizationId, isOpen);

  if (state.mode === "bulkTargets") {
    const handleBulkSubmit = async (targets: AsyncAutocompleteOption[]) => {
      const assignments = targetOptionsToAssignments(targets);
      try {
        await bulkTargetsMutation.mutateAsync({
          orgId: organizationId,
          target: state.target,
          assignments,
        });
        await invalidateRateLimits();
        state.onAfterSave();
        closeDialog();
      } catch (error) {
        reportNonTrpcError(error, "ai-gateway-rate-limits");
      }
    };

    return (
      <GatewayBulkTargetsDialog
        selectedCount={state.selectedCount}
        initialTargets={
          state.initialAssignments
            ? assignmentsToTargetOptions(state.initialAssignments, {
                everyoneLabel: GATEWAY_RATE_LIMIT_EVERYONE_LABEL,
              })
            : []
        }
        targetPicker={targetPicker}
        everyoneOption={EVERYONE_OPTION}
        subjectSingular="rate limit"
        subjectPlural="rate limits"
        isSubmitting={bulkTargetsMutation.isPending}
        errorMessage={bulkTargetsMutation.error?.message ?? null}
        onSubmit={handleBulkSubmit}
      />
    );
  }

  const handleFormSubmit = async (values: GatewayRateLimitFormValues) => {
    const assignments = targetOptionsToAssignments(values.targets);
    try {
      if (state.mode === "create") {
        await createMutation.mutateAsync({
          orgId: organizationId,
          name: values.name,
          requestsPerMinute: values.requestsPerMinute,
          modelPatterns: values.modelPatterns,
          callerScope: values.callerScope,
          modelScope: values.modelScope,
          assignments,
        });
      } else {
        await updateMutation.mutateAsync({
          orgId: organizationId,
          id: state.rateLimit.id,
          name: values.name,
          requestsPerMinute: values.requestsPerMinute,
          modelPatterns: values.modelPatterns,
          callerScope: values.callerScope,
          modelScope: values.modelScope,
          expectedUpdatedAt: state.rateLimit.updatedAt,
          assignments,
        });
      }
      await invalidateRateLimits();
      closeDialog();
    } catch (error) {
      reportNonTrpcError(error, "ai-gateway-rate-limits");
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
          targets: [DEFAULT_EVERYONE_TARGET],
        }
      : {
          name: state.rateLimit.name,
          requestsPerMinute: state.rateLimit.requestsPerMinute,
          modelPatterns: state.rateLimit.modelPatterns,
          callerScope: state.rateLimit.callerScope,
          modelScope: state.rateLimit.modelScope,
          targets: assignmentsToTargetOptions(state.rateLimit.assignments, {
            everyoneLabel: GATEWAY_RATE_LIMIT_EVERYONE_LABEL,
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
