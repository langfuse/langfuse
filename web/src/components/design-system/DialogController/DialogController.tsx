"use client";

import * as DialogPrimitive from "@radix-ui/react-dialog";
import * as React from "react";
import { DialogExitContext } from "@/src/context/DialogExitContext/DialogExitContext";

const EXIT_FALLBACK_MS = 500;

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

function DialogController<State = void>({
  initialState,
  children,
  onBeforeClose,
  onDismiss,
  renderDialog,
}: DialogControllerProps<State>) {
  const [controllerState, setControllerState] = React.useState<
    | { status: "uninitialized"; openDialogInstanceId: number }
    | {
        status: "initialized";
        isOpen: boolean;
        state: State;
        openDialogInstanceId: number;
      }
  >(() => {
    const state = initialState?.();
    return state === undefined
      ? { status: "uninitialized", openDialogInstanceId: -1 }
      : { status: "initialized", isOpen: true, state, openDialogInstanceId: 0 };
  });

  const instanceId = controllerState.openDialogInstanceId;
  const isClosing =
    controllerState.status === "initialized" && !controllerState.isOpen;
  const closingInstanceId = React.useRef<number | null>(null);
  React.useLayoutEffect(() => {
    closingInstanceId.current = isClosing ? instanceId : null;
    return () => {
      closingInstanceId.current = null;
    };
  }, [instanceId, isClosing]);

  const closeDialog = () => {
    if (onBeforeClose?.() === false) return false;

    setControllerState((currentState) =>
      currentState.status === "initialized" &&
      controllerState.status === "initialized" &&
      currentState.openDialogInstanceId === controllerState.openDialogInstanceId
        ? { ...currentState, isOpen: false }
        : currentState,
    );
    return true;
  };

  const finishExit = React.useCallback(() => {
    setControllerState((currentState) =>
      currentState.status === "initialized" &&
      !currentState.isOpen &&
      currentState.openDialogInstanceId === instanceId
        ? {
            status: "uninitialized",
            openDialogInstanceId: currentState.openDialogInstanceId,
          }
        : currentState,
    );
  }, [instanceId]);

  React.useEffect(() => {
    if (!isClosing) return;

    // Independent dialog roots don't report exit through our context.
    // Allow time for the standard exit animation before clearing the payload.
    const timeout = setTimeout(finishExit, EXIT_FALLBACK_MS);
    return () => clearTimeout(timeout);
  }, [finishExit, isClosing]);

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
        openDialog: (...args) =>
          setControllerState((currentState) => ({
            status: "initialized",
            isOpen: true,
            state: args[0] as State,
            openDialogInstanceId: currentState.openDialogInstanceId + 1,
          })),
      })}
      {controllerState.status === "initialized" ? (
        // Keep the closed content mounted for Radix's exit animation, but
        // start a fresh content instance whenever the dialog opens again.
        <DialogExitContext.Provider
          key={controllerState.openDialogInstanceId}
          value={{
            isClosing: () => closingInstanceId.current === instanceId,
            finishExit,
          }}
        >
          {renderDialog({
            state: controllerState.state,
            isOpen: controllerState.isOpen,
            closeDialog,
          })}
        </DialogExitContext.Provider>
      ) : null}
    </DialogPrimitive.Root>
  );
}

export { DialogController };
