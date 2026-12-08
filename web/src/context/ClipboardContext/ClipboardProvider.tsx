"use client";

import { type ReactNode } from "react";
import { copyTextToClipboard } from "@/src/utils/clipboard";
import { ClipboardContext } from "./useClipboard.pure";

const clipboard = { copyText: copyTextToClipboard };

export function ClipboardProvider({ children }: { children: ReactNode }) {
  return (
    <ClipboardContext.Provider value={clipboard}>
      {children}
    </ClipboardContext.Provider>
  );
}
