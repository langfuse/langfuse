import { useState, type ReactNode } from "react";
import { ConfirmationDialogController } from "@/src/components/design-system/ConfirmationDialogController/ConfirmationDialogController";
import { formatActionError } from "@/src/features/rbac/fns/formatActionError";

export type EvaluatorDeleteSelection =
  | { scope: "selected"; evaluatorIds: string[] }
  | { scope: "allMatching" };

export function EvaluatorBulkDeleteDialogController({
  children,
}: {
  children: (control: {
    openDialog: (
      selection: EvaluatorDeleteSelection,
      onConfirm: (selection: EvaluatorDeleteSelection) => Promise<void>,
    ) => void;
  }) => ReactNode;
}) {
  const [error, setError] = useState<string | undefined>();

  return (
    <ConfirmationDialogController<{
      selection: EvaluatorDeleteSelection;
      onConfirm: (selection: EvaluatorDeleteSelection) => Promise<void>;
    }>
      title={({ selection }) =>
        (
          {
            allMatching: "Delete all matching evaluators?",
            selected: "Delete selected evaluators?",
          } satisfies Record<EvaluatorDeleteSelection["scope"], string>
        )[selection.scope]
      }
      text="All versions and evaluation rule assignments will be deleted."
      confirmLabel="Delete evaluators"
      variant="destructive"
      error={error}
      onAfterDismiss={() => setError(undefined)}
      onConfirm={async ({ selection, onConfirm }) => {
        setError(undefined);
        try {
          await onConfirm(selection);
        } catch (err) {
          setError(
            formatActionError(err, "Couldn't delete evaluators. Try again."),
          );
          throw err;
        }
      }}
    >
      {({ openDialog }) =>
        children({
          openDialog: (selection, onConfirm) => {
            setError(undefined);
            openDialog({ selection, onConfirm });
          },
        })
      }
    </ConfirmationDialogController>
  );
}
