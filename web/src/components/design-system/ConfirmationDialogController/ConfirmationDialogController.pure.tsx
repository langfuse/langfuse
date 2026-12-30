"use client";

import * as React from "react";

import { Banner } from "../Banner/Banner.pure";
import { Dialog } from "@/src/components/design-system/Dialog/Dialog.pure";
import { DialogController } from "@/src/components/design-system/DialogController/DialogController.pure";
import { FormField } from "@/src/components/design-system/FormField/FormField.pure";
import { Input } from "@/src/components/design-system/fields/Input/Input.pure";

type ConfirmationDialogValueCallback<TValue, TResult> = [TValue] extends [
  undefined,
]
  ? () => TResult
  : (value: TValue) => TResult;

type ConfirmationDialogContent<TValue> =
  | string
  | ([TValue] extends [undefined] ? never : (value: TValue) => string);

function ConfirmationDialogController<TValue = undefined>({
  children,
  confirmationText,
  confirmLabel,
  disabled = false,
  error,
  loading: externalLoading = false,
  noCapture = false,
  onAfterDismiss,
  onConfirm,
  text,
  title,
  variant,
}: {
  children: (control: {
    isOpen: boolean;
    openDialog: ConfirmationDialogValueCallback<TValue, void>;
  }) => React.ReactNode;
  confirmationText?: ConfirmationDialogContent<TValue>;
  confirmLabel: string;
  disabled?: boolean;
  error?: string;
  loading?: boolean;
  /** Blocks the dialog from session replay, for titles or text with customer data. */
  noCapture?: boolean;
  onAfterDismiss?: () => void;
  onConfirm: ConfirmationDialogValueCallback<TValue, void | Promise<void>>;
  text: ConfirmationDialogContent<TValue>;
  title: ConfirmationDialogContent<TValue>;
  variant: "default" | "destructive";
}) {
  const [confirmationInput, setConfirmationInput] = React.useState("");
  const [confirming, setConfirming] = React.useState(false);
  const loading = externalLoading || confirming;

  const [selectedValue, setSelectedValue] = React.useState<TValue>();

  const resolvedConfirmationText = React.useMemo(() => {
    if (typeof confirmationText !== "function") return confirmationText;
    if (selectedValue === undefined) return undefined;
    return (confirmationText as (value: TValue) => string)(selectedValue);
  }, [confirmationText, selectedValue]);
  const requiresConfirmationInput = Boolean(resolvedConfirmationText);

  const resolvedTitle = React.useMemo(() => {
    if (typeof title === "string") return title;
    if (selectedValue === undefined) return "";
    return (title as (value: TValue) => string)(selectedValue);
  }, [title, selectedValue]);

  const resolvedText = React.useMemo(() => {
    if (typeof text === "string") return text;
    if (selectedValue === undefined) return "";
    return (text as (value: TValue) => string)(selectedValue);
  }, [text, selectedValue]);

  return (
    <DialogController
      onBeforeClose={() => !loading}
      onDismiss={() => {
        onAfterDismiss?.();
      }}
      renderDialog={({ closeDialog }) => (
        <Dialog
          noCapture={noCapture}
          title={resolvedTitle}
          actions={[
            {
              disabled:
                disabled ||
                (requiresConfirmationInput &&
                  confirmationInput !== resolvedConfirmationText),
              label: confirmLabel,
              loading,
              onClick: async () => {
                if (loading) return;
                setConfirming(true);
                try {
                  await (
                    onConfirm as (
                      value: TValue | undefined,
                    ) => void | Promise<void>
                  )(selectedValue);
                } catch {
                  return;
                } finally {
                  setConfirming(false);
                }
                closeDialog();
              },
              variant,
            },
          ]}
        >
          <Dialog.Body>
            <p className="text-muted-foreground text-sm">{resolvedText}</p>
            {error ? (
              <Banner variant="error" title="Error">
                <p className="ph-no-capture whitespace-pre-wrap">{error}</p>
              </Banner>
            ) : null}
            {requiresConfirmationInput ? (
              <FormField
                label={`To confirm, enter the required value: ${resolvedConfirmationText}`}
              >
                {({ id }) => (
                  <Input
                    id={id}
                    value={confirmationInput}
                    onChange={(event) =>
                      setConfirmationInput(event.target.value)
                    }
                    disabled={loading}
                  />
                )}
              </FormField>
            ) : null}
          </Dialog.Body>
        </Dialog>
      )}
    >
      {(control) =>
        children({
          isOpen: control.isOpen,
          openDialog: ((value?: TValue) => {
            setConfirmationInput("");
            setSelectedValue(() => value);
            control.openDialog();
          }) as ConfirmationDialogValueCallback<TValue, void>,
        })
      }
    </DialogController>
  );
}

export { ConfirmationDialogController };
