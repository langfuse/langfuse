import { Dialog } from "@/src/components/design-system/Dialog/Dialog";
import { FormError } from "@/src/components/design-system/FormError/FormError";

export interface DeleteAutomationDialogProps {
  isPending: boolean;
  error?: string | null;
  onConfirm: () => void;
}

export function DeleteAutomationDialog({
  isPending,
  error,
  onConfirm,
}: DeleteAutomationDialogProps) {
  return (
    <Dialog
      size="sm"
      title="Please confirm"
      actions={[
        {
          label: "Delete Automation",
          variant: "destructive",
          loading: isPending,
          onClick: onConfirm,
        },
      ]}
    >
      <Dialog.Body>
        <p className="text-muted-foreground text-sm">
          This action permanently deletes this automation and execution history.
          This cannot be undone.
        </p>
        <FormError message={error} announce />
      </Dialog.Body>
    </Dialog>
  );
}
