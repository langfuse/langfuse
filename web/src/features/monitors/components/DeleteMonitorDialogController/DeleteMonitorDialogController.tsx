import type { ComponentProps } from "react";
import { ConfirmationDialogController } from "@/src/components/design-system/ConfirmationDialogController/ConfirmationDialogController";

export function DeleteMonitorDialogController({
  children,
  monitorName,
  deleting,
  disabled,
  onDelete,
}: {
  children: ComponentProps<
    typeof ConfirmationDialogController<undefined>
  >["children"];
  monitorName: string;
  deleting: boolean;
  disabled?: boolean;
  onDelete: () => Promise<void>;
}) {
  return (
    <ConfirmationDialogController
      title="Delete alert"
      text={`This permanently deletes "${monitorName}". This action cannot be undone.`}
      confirmLabel="Delete alert"
      variant="destructive"
      loading={deleting}
      disabled={disabled}
      onConfirm={onDelete}
    >
      {children}
    </ConfirmationDialogController>
  );
}
