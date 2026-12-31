import { TableActionDialog } from "@/src/features/table/components/TableActionDialog";
import { type TableActionMenuDialogProps } from "@/src/features/table/components/TableActionMenu";

/** Stays mounted beside the table so a closing dialog survives a cleared selection. */
export function TableActionMenuDialog({
  projectId,
  tableName,
  action,
  isOpen,
  onClose,
  onSuccess,
}: TableActionMenuDialogProps) {
  return (
    <TableActionDialog
      isOpen={isOpen}
      onClose={onClose}
      onSuccess={onSuccess}
      action={action}
      projectId={projectId}
      tableName={tableName}
    />
  );
}
