import { createContext, useContext } from "react";

type ClipboardActions = {
  copyText: (text: string) => Promise<void>;
  copyRichText: (content: { text: string; html: string }) => Promise<void>;
};

export const ClipboardContext = createContext<ClipboardActions | null>(null);

export function useClipboard() {
  const clipboard = useContext(ClipboardContext);
  if (clipboard === null) {
    throw new Error("useClipboard must be used within a ClipboardProvider.");
  }
  return clipboard;
}
