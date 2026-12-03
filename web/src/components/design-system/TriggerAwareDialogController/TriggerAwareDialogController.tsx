"use client";

import type { ComponentProps, MouseEventHandler, ReactNode } from "react";

import type { Dialog } from "../Dialog/Dialog";
import { DialogController } from "../DialogController/DialogController";

type OpenArgs<State> = [State] extends [void] ? [] : [state: State];

type TriggerAwareDialogControllerProps<State> = {
  children: (controls: {
    getTriggerProps: <Element extends HTMLElement>(
      ...args: OpenArgs<State>
    ) => {
      "aria-haspopup": "dialog";
      onClick: MouseEventHandler<Element>;
    };
  }) => ReactNode;
  renderDialog: (controls: {
    state: State;
    binding: {
      onCloseAutoFocus: NonNullable<
        ComponentProps<typeof Dialog>["onCloseAutoFocus"]
      >;
      close: () => void;
    };
  }) => ReactNode;
};

function TriggerAwareDialogController<State = void>({
  children,
  renderDialog,
}: TriggerAwareDialogControllerProps<State>) {
  return (
    <DialogController<{ args: OpenArgs<State>; opener: HTMLElement }>
      renderDialog={({ state: { args, opener }, closeDialog }) =>
        renderDialog({
          state: args[0] as State,
          binding: {
            close: closeDialog,
            onCloseAutoFocus: (event) => {
              if (event.defaultPrevented) return;

              if (opener.isConnected) {
                event.preventDefault();
                opener.focus();
              }
            },
          },
        })
      }
    >
      {({ openDialog }) =>
        children({
          getTriggerProps: (...args) => ({
            "aria-haspopup": "dialog",
            onClick: (event) => {
              openDialog({ opener: event.currentTarget, args });
            },
          }),
        })
      }
    </DialogController>
  );
}

export { TriggerAwareDialogController };
