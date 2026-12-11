"use client";

import { useLayoutEffect } from "react";

import { ConfirmationDialogController } from "@/src/components/design-system/ConfirmationDialogController/ConfirmationDialogController";
import { ControlledInAppAgentWindow } from "@/src/features/in-app-agent/components/ControlledInAppAgentWindow";
import type { InAppAgentWindowConversation } from "@/src/features/in-app-agent/components/InAppAgentWindow";
import {
  IN_APP_AGENT_DOCK_WIDTH,
  InAppAgentWindowFrame,
} from "@/src/features/in-app-agent/components/InAppAgentWindowFrame";
import { InAppAgentWindowShell } from "@/src/features/in-app-agent/components/InAppAgentWindowShell";
import {
  useInAppAiAgent,
  useIsInAppAgentLauncherVisible,
} from "@/src/features/in-app-agent/components/InAppAiAgentProvider";
import type { InAppAgentLayoutMode } from "@/src/features/in-app-agent/lib/useInAppAgentLayoutMode";
import { usePostHogClientCapture } from "@/src/features/posthog-analytics/usePostHogClientCapture";
import { useIsHandheld } from "@/src/hooks/use-mobile";
import { useWatchedPromiseCallback } from "@/src/hooks/useWatchedPromiseCallback";

/**
 * The layout the window currently takes inline with the page content, or null
 * while it is closed or shown as the handheld drawer. A phone has one
 * presentation, so the layout mode only applies on desktop.
 */
export function useInAppAgentInlinePresentation(): InAppAgentLayoutMode | null {
  const isInAppAgentLauncherVisible = useIsInAppAgentLauncherVisible();
  const { open, layoutMode } = useInAppAiAgent();
  const isHandheld = useIsHandheld();

  if (!isInAppAgentLauncherVisible || !open || isHandheld) {
    return null;
  }

  return layoutMode;
}

/**
 * Hosts the assistant window: inline beside the page content on desktop
 * (docked right or full page), a full-screen drawer on a phone. Must be
 * rendered from a scope that survives route changes (the authenticated
 * layout), NOT from per-page chrome like PageHeader — otherwise the open
 * window unmounts on every navigation.
 */
export function InAppAgentWindowHost() {
  const capture = usePostHogClientCapture();
  const { deleteConversation, open, setOpen, setLayoutMode } =
    useInAppAiAgent();
  const inlinePresentation = useInAppAgentInlinePresentation();
  const isHandheld = useIsHandheld();
  const [deleteConversationWithLoading, isDeletingConversation] =
    useWatchedPromiseCallback(deleteConversation, [deleteConversation]);

  // External system: the document root. Panels pinned to the window's right
  // edge (the table peek) portal outside the app tree. They read the variable
  // to stop at the dock instead of covering it, and the attribute to hide
  // with the page content while the assistant takes the full page.
  useLayoutEffect(() => {
    if (!inlinePresentation) {
      return;
    }

    const root = document.documentElement;

    if (inlinePresentation === "full") {
      root.setAttribute("data-in-app-agent-full-page", "");

      return () => {
        root.removeAttribute("data-in-app-agent-full-page");
      };
    }

    root.style.setProperty(
      "--in-app-agent-dock-width",
      IN_APP_AGENT_DOCK_WIDTH,
    );

    return () => {
      root.style.removeProperty("--in-app-agent-dock-width");
    };
  }, [inlinePresentation]);

  const handleExpandedChange = (nextIsExpanded: boolean) => {
    const nextLayoutMode = nextIsExpanded ? "full" : "dock-right";

    capture("in_app_agent:layout_changed", { layoutMode: nextLayoutMode });
    setLayoutMode(nextLayoutMode);
  };

  const handleClose = () => {
    setOpen(false);
  };

  return (
    <ConfirmationDialogController<InAppAgentWindowConversation>
      title="Delete conversation"
      text="This removes the conversation from your recent conversations. This action cannot be undone."
      confirmLabel="Delete conversation"
      variant="destructive"
      loading={isDeletingConversation}
      onConfirm={(conversation) =>
        deleteConversationWithLoading(conversation.id)
      }
    >
      {(deleteConversationDialog) => {
        const renderWindow = (isExpanded: boolean) => (
          <ControlledInAppAgentWindow
            isExpanded={isExpanded}
            onDeleteConversation={(conversation) => {
              deleteConversationDialog.openDialog(conversation);
            }}
            onExpandedChange={handleExpandedChange}
            onClose={handleClose}
          />
        );

        if (isHandheld) {
          return (
            <InAppAgentWindowShell open={open} onClose={handleClose}>
              {renderWindow(false)}
            </InAppAgentWindowShell>
          );
        }

        return inlinePresentation ? (
          <InAppAgentWindowFrame layoutMode={inlinePresentation}>
            {renderWindow(inlinePresentation === "full")}
          </InAppAgentWindowFrame>
        ) : null;
      }}
    </ConfirmationDialogController>
  );
}
