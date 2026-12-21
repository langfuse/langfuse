import { useEffect } from "react";
import { ConfirmationDialogController } from "@/src/components/design-system/ConfirmationDialogController/ConfirmationDialogController";

export function RulesOverviewDeleteDialog({
  deleteRequest,
  onRequestConsumed,
  deletePending,
  onConfirmDelete,
}: {
  deleteRequest: number | null;
  onRequestConsumed: () => void;
  deletePending: boolean;
  onConfirmDelete: () => Promise<unknown>;
}) {
  return (
    <ConfirmationDialogController<number>
      title="Delete evaluation rules?"
      text={(count) =>
        `This permanently deletes ${count} rule${count === 1 ? "" : "s"} and its evaluator assignments.`
      }
      confirmLabel="Delete"
      variant="destructive"
      loading={deletePending}
      onConfirm={async () => {
        await onConfirmDelete();
      }}
    >
      {({ openDialog }) => (
        <OpenRequestedDialog
          request={deleteRequest}
          openDialog={openDialog}
          onOpened={onRequestConsumed}
        />
      )}
    </ConfirmationDialogController>
  );
}

function OpenRequestedDialog({
  request,
  openDialog,
  onOpened,
}: {
  request: number | null;
  openDialog: (count: number) => void;
  onOpened: () => void;
}) {
  useEffect(() => {
    if (request == null) return;
    openDialog(request);
    onOpened();
  }, [request, openDialog, onOpened]);
  return <span className="hidden" />;
}
