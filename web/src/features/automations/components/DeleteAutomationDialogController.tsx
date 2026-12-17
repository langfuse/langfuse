import { useEffect, useRef } from "react";
import type * as React from "react";

import { DialogController } from "@/src/components/design-system/DialogController/DialogController";
import { api, reportNonTrpcError, reportTrpcError } from "@/src/utils/api";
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
  const isDialogOpenRef = useRef(false);
  const dialogSessionRef = useRef(0);
  const pendingSessionRef = useRef(0);

  useEffect(() => {
    return () => {
      isDialogOpenRef.current = false;
    };
  }, []);

  const deleteAutomationMutation = api.automations.deleteAutomation.useMutation(
    {
      onSuccess: () => {
        onSuccess?.();

        utils.automations.invalidate();
      },
      onError: (error) => {
        const isInlineVisible =
          isDialogOpenRef.current &&
          pendingSessionRef.current === dialogSessionRef.current;
        reportTrpcError(error, "automations", {
          showToast: !isInlineVisible,
        });
      },
    },
  );

  const disabled = hasAccess
    ? undefined
    : { reason: "You don't have permission to delete this automation." };

  const handleDelete = async (closeDialog: () => void) => {
    const requestSession = dialogSessionRef.current;
    pendingSessionRef.current = requestSession;
    try {
      await deleteAutomationMutation.mutateAsync({
        projectId,
        automationId,
      });
      if (
        isDialogOpenRef.current &&
        dialogSessionRef.current === requestSession
      ) {
        isDialogOpenRef.current = false;
        dialogSessionRef.current += 1;
        closeDialog();
      }
    } catch (error) {
      reportNonTrpcError(error, "automations");
    }
  };

  return (
    <DialogController
      onDismiss={() => {
        isDialogOpenRef.current = false;
        dialogSessionRef.current += 1;
        deleteAutomationMutation.reset();
      }}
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
            isDialogOpenRef.current = true;
            openDialog();
          },
        })
      }
    </DialogController>
  );
};
