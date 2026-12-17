import React, { useCallback } from "react";
import { Button } from "@/src/components/ui/button";
import { DisabledActionTooltip } from "@/src/components/design-system/DisabledActionTooltip/DisabledActionTooltip";
import { KeyboardShortcut } from "@/src/components/design-system/KeyboardShortcut/KeyboardShortcut";
import { Play } from "@langfuse/icons";
import { ResetPlaygroundButton } from "@/src/features/playground/page/components/ResetPlaygroundButton";
import { useWindowCoordination } from "@/src/features/playground/page/hooks/useWindowCoordination";
import { usePersistedWindowIds } from "@/src/features/playground/page/hooks/usePersistedWindowIds";
import useCommandEnter from "@/src/features/playground/page/hooks/useCommandEnter";
import { type MultiWindowState } from "@/src/features/playground/page/types";
import Page from "@/src/components/layouts/Page";
import MultiWindowPlayground from "@/src/features/playground/page/components/MultiWindowPlayground";
import { NoModelConfiguredAlert } from "@/src/features/playground/page/components/NoModelConfiguredAlert";
import { MessageSearchProvider } from "@/src/components/ChatMessages/messageSearch/MessageSearchProvider";
import { MessageSearchToolbar } from "@/src/components/ChatMessages/messageSearch/toolbar";
import useProjectIdFromURL from "@/src/hooks/useProjectIdFromURL";
import { useHasProjectAccess } from "@/src/features/rbac/utils/checkProjectAccess";
import { Spinner } from "@/src/components/design-system/Spinner/Spinner";

/**
 * PlaygroundPage Component
 *
 * Main playground page that provides the multi-window playground experience
 * for prompt testing and comparison. Manages window state at the page level
 * to enable header controls integration.
 *
 * Key Features:
 * - Multi-window playground for side-by-side comparison
 * - Integrated header controls for window management
 * - Global execution controls (Run All, Stop All)
 * - Window count display and management
 * - Reset playground functionality for starting fresh
 * - Persistent window IDs across page refreshes
 *
 * Architecture:
 * - Page-level window state management
 * - Header integration with multi-window controls
 * - Global coordination through useWindowCoordination hook
 * - Clean single-header design
 */
function getRunAllDisabledReason({
  canExecute,
  hasAnyModelConfigured,
  hasAnyContent,
}: {
  canExecute: boolean;
  hasAnyModelConfigured: boolean;
  hasAnyContent: boolean;
}): string | undefined {
  if (!canExecute) {
    return "You don't have permission to run the playground";
  }
  if (!hasAnyModelConfigured) {
    return "Configure a model in project settings first";
  }
  if (!hasAnyContent) {
    return "Add a message with content to run";
  }
  return undefined;
}

export default function PlaygroundPage() {
  const projectId = useProjectIdFromURL();
  const canExecute = useHasProjectAccess({
    projectId,
    scope: "playground:execute",
  });
  const { windowIds, isLoaded, addWindowWithCopy, removeWindowId } =
    usePersistedWindowIds();

  // Global coordination hook for managing window actions
  const {
    executeAllWindows,
    getExecutionStatus,
    isExecutingAll: globalIsExecutingAll,
    hasAnyModelConfigured,
    hasAnyContent,
  } = useWindowCoordination();

  /**
   * Add a new window to the playground
   * @param sourceWindowId - Optional source window ID to copy state from. If not provided, copies from the most recent window.
   */
  const addWindow = useCallback(
    (sourceWindowId?: string) => {
      const newWindowId = addWindowWithCopy(sourceWindowId);
      if (newWindowId) {
        console.log(`Added new window: ${newWindowId}`);
      } else {
        console.warn("Failed to add new window");
      }
    },
    [addWindowWithCopy],
  );

  /**
   * Remove a window from the playground
   */
  const removeWindow = useCallback(
    (windowId: string) => {
      removeWindowId(windowId);
    },
    [removeWindowId],
  );

  /**
   * Handle global execution of all windows
   */
  const runAllDisabledReason = getRunAllDisabledReason({
    canExecute,
    hasAnyModelConfigured,
    hasAnyContent,
  });
  const isRunAllDisabled =
    Boolean(runAllDisabledReason) || globalIsExecutingAll;
  const handleExecuteAll = useCallback(async () => {
    if (!isRunAllDisabled) executeAllWindows();
  }, [executeAllWindows, isRunAllDisabled]);

  // Handle command+enter for "Run All" button
  useCommandEnter(!globalIsExecutingAll, handleExecuteAll);

  const getMessageSearchPageLabel = useCallback(
    (_pageId: string, pageIndex: number) =>
      windowIds.length > 1 ? `Window ${pageIndex + 1}` : null,
    [windowIds.length],
  );

  // Don't render until window IDs are loaded
  if (!isLoaded) {
    return (
      <Page
        withPadding={false}
        headerProps={{
          title: "Playground",
          help: {
            description:
              "A sandbox to test and iterate your prompts across multiple windows",
            href: "https://langfuse.com/docs/prompt-management/features/playground",
          },
        }}
      >
        <div className="flex h-full items-center justify-center">
          <Spinner size="xl" />
        </div>
      </Page>
    );
  }

  // Execution status and control states
  const executionStatus = globalIsExecutingAll
    ? getExecutionStatus() ||
      `Executing ${windowIds.length} window${windowIds.length === 1 ? "" : "s"}`
    : getExecutionStatus();

  const runAllButton = (
    <Button
      variant="outline"
      onClick={handleExecuteAll}
      disabled={isRunAllDisabled}
      className="gap-1"
      title={
        runAllDisabledReason
          ? undefined
          : "Run all playground windows simultaneously"
      }
    >
      {globalIsExecutingAll ? (
        <Spinner size="xxs" />
      ) : (
        <Play size="base" color="default" />
      )}
      <span className="hidden items-center gap-1 lg:inline-flex">
        <span>Run All</span>
        <KeyboardShortcut keys={["Mod", "Enter"]} />
      </span>
    </Button>
  );

  const windowState: MultiWindowState = {
    windowIds,
    isExecutingAll: globalIsExecutingAll,
  };

  return (
    <MessageSearchProvider
      pageIds={windowIds}
      getPageLabel={getMessageSearchPageLabel}
    >
      <Page
        scrollable={false}
        withPadding={false}
        headerProps={{
          title: "Playground",
          help: {
            description:
              "A sandbox to test and iterate your prompts across multiple windows",
            href: "https://langfuse.com/docs/prompt-management/features/playground",
          },
          actionButtonsRight: (
            <div className="flex flex-nowrap items-center gap-2">
              <MessageSearchToolbar className="max-w-96" />

              {/* Window Count Display - Hidden on mobile */}
              <div className="text-muted-foreground hidden items-center gap-2 text-sm md:flex">
                <span className="whitespace-nowrap">
                  {windowIds.length} window
                  {windowIds.length === 1 ? "" : "s"}
                </span>
                {executionStatus && (
                  <>
                    <span className="hidden sm:inline">•</span>
                    <div className="flex items-center gap-1">
                      <Spinner size="xxs" />
                      <span className="hidden whitespace-nowrap sm:inline">
                        {executionStatus}
                      </span>
                    </div>
                  </>
                )}
              </div>

              {/* Multi-Window Controls - Hidden on mobile */}
              <div className="hidden shrink-0 md:flex">
                {runAllDisabledReason ? (
                  <DisabledActionTooltip label={runAllDisabledReason}>
                    {runAllButton}
                  </DisabledActionTooltip>
                ) : (
                  runAllButton
                )}
              </div>

              {/* Reset Playground Button */}
              <ResetPlaygroundButton />
            </div>
          ),
        }}
      >
        <div className="flex h-full flex-col">
          {!hasAnyModelConfigured && projectId && (
            <NoModelConfiguredAlert projectId={projectId} />
          )}
          <div className="flex-1 overflow-hidden">
            <MultiWindowPlayground
              windowState={windowState}
              onRemoveWindow={removeWindow}
              onAddWindow={addWindow}
            />
          </div>
        </div>
      </Page>
    </MessageSearchProvider>
  );
}
