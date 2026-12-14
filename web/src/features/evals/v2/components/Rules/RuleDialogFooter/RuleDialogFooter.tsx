/* eslint-disable @typescript-eslint/no-deprecated -- Legacy UI usage retained during migration to design-system components. */
import { EvalTargetObject } from "@langfuse/shared";
import { Button } from "@/src/components/ui/button";
import { DialogFooter } from "@/src/components/ui/dialog";
import { Tooltip } from "@/src/components/design-system/Tooltip/Tooltip";
import {
  findUnreadableAssignments,
  isRuleDraftDirty,
} from "@/src/features/evals/v2/stores/createRuleSetupStore";
import { useRuleSetupStore } from "@/src/features/evals/v2/stores/RuleSetupStoreProvider";

export function RuleDialogFooter({
  mutationPending,
  nameGenerationPending,
  isEditing,
  canEdit,
  nameAIAssistanceAvailable,
  onCancel,
  onSave,
}: {
  mutationPending: boolean;
  nameGenerationPending: boolean;
  isEditing: boolean;
  canEdit: boolean;
  nameAIAssistanceAvailable: boolean;
  onCancel: () => void;
  onSave: () => void;
}) {
  const name = useRuleSetupStore((state) => state.name);
  const dirty = useRuleSetupStore(isRuleDraftDirty);
  const isTraceTranscript = useRuleSetupStore(
    (state) => state.targetObject === EvalTargetObject.TRACE_TRANSCRIPT,
  );
  const unreadableEvaluator = useRuleSetupStore(
    (state) => findUnreadableAssignments(state)[0]?.evaluatorName ?? null,
  );
  const nameMissing = !name.trim();
  const nameBlocksSave = nameMissing && !nameAIAssistanceAvailable;
  const mappingBlockedReason =
    unreadableEvaluator === null
      ? null
      : `Map every variable of ${unreadableEvaluator} to ${isTraceTranscript ? "trace threads" : "observation fields"} before saving.`;
  const blockedReason = nameBlocksSave
    ? "Add a rule name before saving."
    : mappingBlockedReason;
  const saveButton = (
    <Button
      type="button"
      loading={mutationPending || nameGenerationPending}
      loadingText={
        nameGenerationPending ? "Generating name..." : "Validating rule..."
      }
      disabled={
        !canEdit ||
        (isEditing && !dirty) ||
        blockedReason !== null ||
        mutationPending ||
        nameGenerationPending
      }
      className={blockedReason === null ? undefined : "pointer-events-none"}
      onClick={onSave}
    >
      {isEditing ? "Save changes" : "Save and activate"}
    </Button>
  );

  return (
    <DialogFooter>
      <Button type="button" variant="outline" onClick={onCancel}>
        {dirty ? "Cancel" : "Close"}
      </Button>
      {blockedReason !== null && canEdit ? (
        <Tooltip label={blockedReason}>
          {({ getTriggerProps }) => (
            <span
              {...getTriggerProps()}
              className="inline-flex cursor-not-allowed"
            >
              {saveButton}
            </span>
          )}
        </Tooltip>
      ) : (
        saveButton
      )}
    </DialogFooter>
  );
}
