"use client";

import * as DialogPrimitive from "@radix-ui/react-dialog";
import * as React from "react";
import { DialogExitContext } from "@/src/context/DialogExitContext/DialogExitContext.pure";

const EXIT_FALLBACK_MS = 500;

type DialogControllerProps<State = void> = {
  initialState?: () => State | undefined;
  children: (control: {
    isOpen: boolean;
    /** True from open until close autofocus finishes, including the exit animation. */
    isMounted: boolean;
    openDialog: (...args: [State] extends [void] ? [] : [state: State]) => void;
    /** Opens the dialog and uses the supplied element as the focus return target. */
    openDialogFrom: (
      opener: HTMLElement,
      ...args: [State] extends [void] ? [] : [state: State]
    ) => void;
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
        opener: HTMLElement | null;
        openDialogInstanceId: number;
      }
  >(() => {
    const state = initialState?.();
    return state === undefined
      ? { status: "uninitialized", openDialogInstanceId: -1 }
      : {
          status: "initialized",
          isOpen: true,
          state,
          opener: null,
          openDialogInstanceId: 0,
        };
  });

  const instanceId = controllerState.openDialogInstanceId;
  const isClosing =
    controllerState.status === "initialized" && !controllerState.isOpen;
  const closingInstanceId = React.useRef<number | null>(null);
  const latestContent = React.useRef<HTMLDivElement | null>(null);

  React.useLayoutEffect(() => {
    return () => {
      closingInstanceId.current = null;
    };
  }, [instanceId]);

  React.useLayoutEffect(() => {
    if (isClosing) closingInstanceId.current = instanceId;
  }, [instanceId, isClosing]);

  const registerContent = React.useCallback((content: HTMLDivElement) => {
    latestContent.current = content;
  }, []);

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

  const openDialogFrom = (opener: Element | null, state: State) => {
    setControllerState((currentState) => ({
      status: "initialized",
      isOpen: true,
      state,
      opener: opener instanceof HTMLElement ? opener : null,
      openDialogInstanceId: currentState.openDialogInstanceId + 1,
    }));
  };

  return (
    <>
      {/* Caller content may itself belong to an enclosing dialog root. */}
      {children({
        isOpen:
          controllerState.status === "initialized" && controllerState.isOpen,
        isMounted: controllerState.status === "initialized",
        openDialog: (...args) =>
          openDialogFrom(document.activeElement, args[0] as State),
        openDialogFrom: (opener, ...args) =>
          openDialogFrom(opener, args[0] as State),
      })}
      <DialogPrimitive.Root
        open={
          controllerState.status === "initialized" && controllerState.isOpen
        }
        onOpenChange={(open) => {
          if (open) return;
          if (closeDialog()) onDismiss?.();
        }}
      >
        {controllerState.status === "initialized" ? (
          // Keep the closed content mounted for Radix's exit animation, but
          // start a fresh content instance whenever the dialog opens again.
          <DialogExitContext.Provider
            key={controllerState.openDialogInstanceId}
            value={{
              registerContent,
              claimCloseAutoFocus: (target) => {
                if (
                  closingInstanceId.current !== instanceId ||
                  latestContent.current !== target
                ) {
                  return false;
                }
                closingInstanceId.current = null;
                latestContent.current = null;
                return true;
              },
              opener: controllerState.opener,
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
    </>
  );
}

export { DialogController };
