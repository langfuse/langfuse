import { Check } from "@langfuse/icons";
import { Button } from "@/src/components/design-system/Button/Button";
import { DisabledActionTooltip } from "@/src/components/design-system/DisabledActionTooltip/DisabledActionTooltip";

export type EvaluatorSetupFooterViewProps = {
  closeLabel: string;
  saveLabel: string;
  isSaving: boolean;
  isSaved: boolean;
  saveDisabled: boolean;
  disabledReason: string | null;
  onClose: () => void;
  onSave: () => void;
};

export function EvaluatorSetupFooterView(props: EvaluatorSetupFooterViewProps) {
  const {
    closeLabel,
    saveLabel,
    isSaving,
    isSaved,
    saveDisabled,
    disabledReason,
    onClose,
    onSave,
  } = props;
  const saveButton = (
    <Button
      type="button"
      variant="primary"
      icon={isSaved ? Check : undefined}
      text={saveLabel}
      disabled={saveDisabled}
      loading={isSaving}
      onClick={onSave}
    />
  );

  return (
    <div className="flex shrink-0 items-center justify-end gap-2 border-t px-4 py-2.5">
      <Button
        type="button"
        variant="outline"
        text={closeLabel}
        onClick={onClose}
      />
      {disabledReason ? (
        <DisabledActionTooltip label={disabledReason}>
          {saveButton}
        </DisabledActionTooltip>
      ) : (
        saveButton
      )}
    </div>
  );
}
