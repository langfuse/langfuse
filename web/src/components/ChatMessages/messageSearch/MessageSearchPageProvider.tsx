"use client";

import { createContext, useContext, type ReactNode } from "react";

const MessageSearchPageContext = createContext<string | null>(null);

export function MessageSearchPageProvider({
  children,
  pageId,
}: {
  children: ReactNode;
  pageId: string;
}) {
  return (
    <MessageSearchPageContext.Provider value={pageId}>
      {children}
    </MessageSearchPageContext.Provider>
  );
}

export function useOptionalMessageSearchPageId() {
  return useContext(MessageSearchPageContext);
}
