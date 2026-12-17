import type * as React from "react";

import { DialogController } from "@/src/components/design-system/DialogController/DialogController";
import {
  api,
  reportNonTrpcError,
  reportTrpcErrorWithoutToast,
} from "@/src/utils/api";
import { formatActionError } from "@/src/features/rbac/fns/formatActionError";
import { useHasProjectAccess } from "@/src/features/rbac/utils/checkProjectAccess";
import { DeleteAutomationDialog } from "./DeleteAutomationDialog";

type DeleteAutomationDialogControllerProps = {
  projectId: string;
  automationId: string;
  onSuccess?: () => void;
  children: (control: {
    disabled: { reason: string } | undefined;
    openDialog: () => void;
  }) => React.ReactNode;
};

export const DeleteAutomationDialogController = ({
  projectId,
  automationId,
  onSuccess,
  children,
}: DeleteAutomationDialogControllerProps) => {
  const utils = api.useUtils();
  const hasAccess = useHasProjectAccess({
    projectId,
    scope: "automations:CUD",
  });

  const deleteAutomationMutation = api.automations.deleteAutomation.useMutation(
    {
      onSuccess: () => {
        onSuccess?.();

        utils.automations.invalidate();
      },
      onError: (error) => {
        reportTrpcErrorWithoutToast(error, "automations");
      },
    },
  );

  const disabled = hasAccess
    ? undefined
    : { reason: "You don't have permission to delete this automation." };

  const handleDelete = async (closeDialog: () => void) => {
    try {
      await deleteAutomationMutation.mutateAsync({
        projectId,
        automationId,
      });
      closeDialog();
    } catch (error) {
      reportNonTrpcError(error, "automations");
    }
  };

  return (
    <DialogController
      onDismiss={deleteAutomationMutation.reset}
      renderDialog={({ closeDialog }) => (
        <DeleteAutomationDialog
          isPending={deleteAutomationMutation.isPending}
          error={
            deleteAutomationMutation.error
              ? formatActionError(
                  deleteAutomationMutation.error,
                  "Couldn't delete automation. Try again.",
                )
              : null
          }
          onConfirm={() => handleDelete(closeDialog)}
        />
      )}
    >
      {({ openDialog }) =>
        children({
          disabled,
          openDialog: () => {
            if (!hasAccess) return;
            openDialog();
          },
        })
      }
    </DialogController>
  );
};
