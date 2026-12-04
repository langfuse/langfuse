"use client";

import { createContext, useContext, useMemo, type ReactNode } from "react";
import type { InAppAgentMcpAppResult } from "@langfuse/shared/in-app-agent";
import { api } from "@/src/utils/api";

/**
 * Halo as an MCP Apps host (https://github.com/modelcontextprotocol/ext-apps).
 *
 * The worker persists each MCP App call (input and full result) as a
 * render-only event. This provider lists them for the open conversation;
 * tool rows render `InAppAgentMcpAppFrame` for calls that have one.
 */

export type InAppAgentMcpAppsContextValue = {
  projectId: string;
  conversationId: string;
  appsByToolCallId: ReadonlyMap<string, InAppAgentMcpAppResult>;
  /** Posts a user message to the conversation; false when it was not sent. */
  sendMessage: (text: string) => Promise<boolean>;
};

const InAppAgentMcpAppsContext =
  createContext<InAppAgentMcpAppsContextValue | null>(null);

/** The open conversation's MCP App calls, or null outside a conversation. */
export function useInAppAgentMcpApps() {
  return useContext(InAppAgentMcpAppsContext);
}

export function InAppAgentMcpAppsProvider({
  projectId,
  conversationId,
  toolResultCount,
  sendMessage,
  children,
}: {
  projectId: string | undefined;
  conversationId: string | null | undefined;
  /**
   * Tool results the drawer holds. The worker persists an app's event with
   * its tool result, so a new result is when the list can have changed.
   */
  toolResultCount: number;
  sendMessage: (text: string) => Promise<boolean>;
  children: ReactNode;
}) {
  const { data } = api.inAppAgent.listMcpApps.useQuery(
    {
      projectId: projectId ?? "",
      conversationId: conversationId ?? "",
      toolResultCount,
    },
    {
      enabled: Boolean(projectId && conversationId),
      refetchOnWindowFocus: false,
      // Keeps rendered frames while the next count's list loads.
      placeholderData: (previous) => previous,
      retry: false,
    },
  );

  const value = useMemo<InAppAgentMcpAppsContextValue | null>(() => {
    if (!projectId || !conversationId) {
      return null;
    }
    return {
      projectId,
      conversationId,
      appsByToolCallId: new Map(
        (data?.apps ?? []).map((app) => [app.toolCallId, app]),
      ),
      sendMessage,
    };
  }, [conversationId, data?.apps, projectId, sendMessage]);

  return (
    <InAppAgentMcpAppsContext.Provider value={value}>
      {children}
    </InAppAgentMcpAppsContext.Provider>
  );
}
