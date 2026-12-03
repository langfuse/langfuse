import { createContext, useContext } from "react";

export const DialogExitContext = createContext<{
  isClosing: () => boolean;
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
    } finally {
      // Radix runs close autofocus after its content leaves the DOM.
      exit.finishExit();
    }
  };
}
