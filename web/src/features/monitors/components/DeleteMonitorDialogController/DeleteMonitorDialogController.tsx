import type { ComponentProps } from "react";
import { ConfirmationDialogController } from "@/src/components/design-system/ConfirmationDialogController/ConfirmationDialogController";

export function DeleteMonitorDialogController({
  children,
  monitorName,
  deleting,
  disabled,
  error,
  onAfterDismiss,
  onDelete,
}: {
  children: ComponentProps<
    typeof ConfirmationDialogController<undefined>
  >["children"];
  monitorName: string;
  deleting: boolean;
  disabled?: boolean;
  error?: string;
  onAfterDismiss?: () => void;
  onDelete: () => Promise<void>;
}) {
  return (
    <ConfirmationDialogController
      title="Delete alert"
      text={`This permanently deletes "${monitorName}". This action cannot be undone.`}
      confirmLabel="Delete alert"
      variant="destructive"
      error={error}
      loading={deleting}
      disabled={disabled}
      onAfterDismiss={onAfterDismiss}
      onConfirm={onDelete}
    >
      {children}
    </ConfirmationDialogController>
  );
}
