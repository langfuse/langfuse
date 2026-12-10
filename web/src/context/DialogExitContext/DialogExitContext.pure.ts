import { createContext, useCallback, useContext, type Ref } from "react";

export const DialogExitContext = createContext<{
  registerContent: (content: HTMLDivElement) => void;
  claimCloseAutoFocus: (target: EventTarget | null) => boolean;
  opener: HTMLElement | null;
  finishExit: () => void;
} | null>(null);

export function useDialogExit(
  onCloseAutoFocus?: (event: Event) => void,
  forwardedRef?: Ref<HTMLDivElement>,
) {
  const exit = useContext(DialogExitContext);
  const registerContent = exit?.registerContent;
  const contentRef = useCallback(
    (content: HTMLDivElement | null) => {
      if (content) registerContent?.(content);
      if (typeof forwardedRef === "function") return forwardedRef(content);
      if (forwardedRef) forwardedRef.current = content;
    },
    [forwardedRef, registerContent],
  );

  if (!exit) return { contentRef, handleCloseAutoFocus: onCloseAutoFocus };

  const handleCloseAutoFocus = (event: Event) => {
    if (!exit.claimCloseAutoFocus(event.target)) {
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

  return { contentRef, handleCloseAutoFocus };
}
