"use client";

import * as DialogPrimitive from "@radix-ui/react-dialog";
import * as React from "react";

type DialogControllerProps<State = void> = {
  initialState?: () => State | undefined;
  children: (control: {
    isOpen: boolean;
    openDialog: (...args: [State] extends [void] ? [] : [state: State]) => void;
  }) => React.ReactNode;
  onBeforeClose?: () => boolean;
  onDismiss?: () => void;
  renderDialog: (control: {
    state: State;
    /** Visibility is separate from the payload retained during closing. */
    isOpen: boolean;
    closeDialog: () => void;
  }) => React.ReactNode;
};

/** Returns the focus to the element that opened the dialog; set by the DialogController around it. */
const DialogReturnFocusContext = React.createContext<
  ((event: Event) => void) | null
>(null);

function useDialogReturnFocus() {
  return React.useContext(DialogReturnFocusContext);
}

function DialogController<State = void>({
  initialState,
  children,
  onBeforeClose,
  onDismiss,
  renderDialog,
}: DialogControllerProps<State>) {
  const [controllerState, setControllerState] = React.useState<
    | { status: "uninitialized" }
    | {
        status: "initialized";
        isOpen: boolean;
        state: State;
        openCount: number;
      }
  >(() => {
    const state = initialState?.();
    return state === undefined
      ? { status: "uninitialized" }
      : { status: "initialized", isOpen: true, state, openCount: 0 };
  });

  // Without a Radix trigger, focus would go to the body on close.
  const openerRef = React.useRef<HTMLElement | null>(null);
  const returnFocus = (event: Event) => {
    // A dialog that opened as this one closed keeps the focus.
    if (document.activeElement?.closest("[role$='dialog']")) {
      event.preventDefault();
      return;
    }
    const opener = openerRef.current;
    if (!opener?.isConnected) return;
    event.preventDefault();
    opener.focus();
  };

  const closeDialog = () => {
    if (onBeforeClose?.() === false) return false;

    setControllerState((currentState) =>
      currentState.status === "initialized" &&
      controllerState.status === "initialized" &&
      currentState.openCount === controllerState.openCount
        ? { ...currentState, isOpen: false }
        : currentState,
    );
    return true;
  };

  return (
    <DialogPrimitive.Root
      open={controllerState.status === "initialized" && controllerState.isOpen}
      onOpenChange={(open) => {
        if (open) return;
        if (closeDialog()) onDismiss?.();
      }}
    >
      {children({
        isOpen:
          controllerState.status === "initialized" && controllerState.isOpen,
        openDialog: (...args) => {
          openerRef.current =
            document.activeElement instanceof HTMLElement
              ? document.activeElement
              : null;
          setControllerState((currentState) => ({
            status: "initialized",
            isOpen: true,
            state: args[0] as State,
            openCount:
              currentState.status === "initialized"
                ? currentState.openCount + 1
                : 0,
          }));
        },
      })}
      {controllerState.status === "initialized" ? (
        // Keep the closed content mounted for Radix's exit animation, but
        // start a fresh content instance whenever the dialog opens again.
        <DialogReturnFocusContext.Provider value={returnFocus}>
          <React.Fragment key={controllerState.openCount}>
            {renderDialog({
              state: controllerState.state,
              isOpen: controllerState.isOpen,
              closeDialog,
            })}
          </React.Fragment>
        </DialogReturnFocusContext.Provider>
      ) : null}
    </DialogPrimitive.Root>
  );
}

export { DialogController, useDialogReturnFocus };
