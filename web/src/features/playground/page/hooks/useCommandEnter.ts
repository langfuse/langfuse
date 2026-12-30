import { useEffect } from "react";
import { captureUnknownError } from "@/src/utils/captureUnknownError";

export default function useCommandEnter(
  isEnabled: boolean,
  callback: () => Promise<void>,
) {
  useEffect(() => {
    const isMac = window.navigator.userAgent.includes("Mac");

    function handleKeyDown(event: KeyboardEvent) {
      const hasRunAllModifier = isMac ? event.metaKey : event.ctrlKey;

      if (isEnabled && hasRunAllModifier && event.key === "Enter") {
        if (
          event.target instanceof Element &&
          event.target.closest('[role="dialog"], [role="alertdialog"]')
        ) {
          return;
        }

        event.preventDefault();
        event.stopPropagation();
        if (event.repeat) return;

        callback().catch((err) => captureUnknownError("playground.run", err));
      }
    }

    document.addEventListener("keydown", handleKeyDown, true);

    return () => document.removeEventListener("keydown", handleKeyDown, true);
  }, [isEnabled, callback]);
}
