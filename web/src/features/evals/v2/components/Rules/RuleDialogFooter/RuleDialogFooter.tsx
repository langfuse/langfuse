/* eslint-disable @typescript-eslint/no-deprecated -- Legacy UI usage retained during migration to design-system components. */
import { Button } from "@/src/components/ui/button";
import { DialogFooter } from "@/src/components/ui/dialog";
import { FormError } from "@/src/components/design-system/FormError/FormError";
import { Tooltip } from "@/src/components/design-system/Tooltip/Tooltip";
import {
  findIdleTimeError,
  findUnreadableAssignments,
  isRuleDraftDirty,
} from "@/src/features/evals/v2/stores/createRuleSetupStore";
import { useRuleSetupStore } from "@/src/features/evals/v2/stores/RuleSetupStoreProvider";
import { ruleMappingTargetLabel } from "@/src/features/evals/v2/fns/rules/ruleMappingTargetLabel";

export function RuleDialogFooter({
  saveError,
  mutationPending,
  nameGenerationPending,
  isEditing,
  canEdit,
  nameAIAssistanceAvailable,
  onCancel,
  onSave,
}: {
  saveError: string | null;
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
  const targetObject = useRuleSetupStore((state) => state.targetObject);
  const unreadableEvaluator = useRuleSetupStore(
    (state) => findUnreadableAssignments(state)[0]?.evaluatorName ?? null,
  );
  const idleTimeError = useRuleSetupStore(findIdleTimeError);
  const nameMissing = !name.trim();
  const nameBlocksSave = nameMissing && !nameAIAssistanceAvailable;
  const mappingBlockedReason =
    unreadableEvaluator === null
      ? null
      : `Map every variable of ${unreadableEvaluator} to ${ruleMappingTargetLabel(targetObject)} before saving.`;
  const blockedReason = nameBlocksSave
    ? "Add a rule name before saving."
    : (mappingBlockedReason ?? idleTimeError);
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
      <div className="mr-auto self-center">
        <FormError announce message={saveError} />
      </div>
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
