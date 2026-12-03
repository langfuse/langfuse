import { createContext, useContext } from "react";

export const DialogExitContext = createContext<{
  isClosing: () => boolean;
  opener: HTMLElement | null;
  finishExit: () => void;
} | null>(null);

export function useDialogCloseAutoFocus(
  onCloseAutoFocus?: (event: Event) => void,
) {
  const exit = useContext(DialogExitContext);

  if (!exit) return onCloseAutoFocus;

  return (event: Event) => {
    if (!exit.isClosing()) {
      event.preventDefault();
      return;
    }

    try {
      onCloseAutoFocus?.(event);
      if (event.defaultPrevented) return;

      // A dialog opened by another controller can already own focus.
      const focusedDialog = document.activeElement?.closest(
        '[role="dialog"], [role="alertdialog"]',
      );
      if (focusedDialog && !focusedDialog.contains(exit.opener)) {
        event.preventDefault();
        return;
      }

      if (exit.opener?.isConnected) {
        exit.opener.focus();
        if (exit.opener.ownerDocument.activeElement === exit.opener) {
          event.preventDefault();
        }
      }
    } finally {
      // Radix runs close autofocus after its content leaves the DOM.
      exit.finishExit();
    }
  };
}
