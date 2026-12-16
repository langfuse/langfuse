import type { AsyncAutocompleteOption } from "@/src/components/AsyncAutocompleteInput/AsyncAutocompleteInput";
import { GatewayBulkTargetsDialog } from "@/src/features/ai-gateway/components/GatewayBulkTargetsDialog/GatewayBulkTargetsDialog";
import type { GatewayEveryoneOptionOverride } from "@/src/features/ai-gateway/components/GatewayTargetsInput/GatewayTargetsInput";
import {
  GATEWAY_DEFAULT_EVERYONE_LABEL,
  GATEWAY_DEFAULT_EVERYONE_OPTION,
} from "@/src/features/ai-gateway/constants/gatewayTargetConstants";
import { assignmentsToTargetOptions } from "@/src/features/ai-gateway/fns/assignmentsToTargetOptions";
import { targetOptionsToAssignments } from "@/src/features/ai-gateway/fns/targetOptionsToAssignments";
import { useGatewayTargetPicker } from "@/src/features/ai-gateway/hooks/useGatewayTargetPicker";
import type {
  GatewayTargetAssignment,
  GatewayTargetAssignmentInput,
} from "@/src/features/ai-gateway/types/gatewayTargetAssignment";
import { reportNonTrpcError } from "@/src/utils/api";

export type GatewayPolicyBulkTargetsDialogProps<TTarget> = {
  organizationId: string;
  isOpen: boolean;
  target: TTarget;
  selectedCount: number;
  initialAssignments?: readonly GatewayTargetAssignment[];
  everyoneOption?: GatewayEveryoneOptionOverride;
  subjectSingular: string;
  subjectPlural: string;
  isSubmitting: boolean;
  errorMessage: string | null;
  errorReportScope: string;
  onSave: (
    target: TTarget,
    assignments: GatewayTargetAssignmentInput[],
  ) => Promise<unknown>;
  onInvalidate: () => Promise<void>;
  onAfterSave: () => void;
  onClose: () => void;
};

/**
 * Connected bulk "Set applies to" dialog shared by policy controllers.
 * Persists assignments, refreshes cached rows, clears selection, and closes
 * only after a successful save.
 */
export function GatewayPolicyBulkTargetsDialog<TTarget>({
  organizationId,
  isOpen,
  target,
  selectedCount,
  initialAssignments,
  everyoneOption = GATEWAY_DEFAULT_EVERYONE_OPTION,
  subjectSingular,
  subjectPlural,
  isSubmitting,
  errorMessage,
  errorReportScope,
  onSave,
  onInvalidate,
  onAfterSave,
  onClose,
}: GatewayPolicyBulkTargetsDialogProps<TTarget>) {
  const targetPicker = useGatewayTargetPicker(organizationId, isOpen);
  const initialTargets = initialAssignments
    ? assignmentsToTargetOptions(initialAssignments, {
        everyoneLabel: everyoneOption.label ?? GATEWAY_DEFAULT_EVERYONE_LABEL,
      })
    : [];

  const handleSubmit = async (targets: AsyncAutocompleteOption[]) => {
    const assignments = targetOptionsToAssignments(targets);
    try {
      await onSave(target, assignments);
      await onInvalidate();
      onAfterSave();
      onClose();
    } catch (error) {
      reportNonTrpcError(error, errorReportScope);
    }
  };

  return (
    <GatewayBulkTargetsDialog
      selectedCount={selectedCount}
      initialTargets={initialTargets}
      targetPicker={targetPicker}
      everyoneOption={everyoneOption}
      subjectSingular={subjectSingular}
      subjectPlural={subjectPlural}
      isSubmitting={isSubmitting}
      errorMessage={errorMessage}
      onSubmit={handleSubmit}
    />
  );
}
