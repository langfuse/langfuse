/* eslint-disable @repo/no-null-render -- Legacy UI usage retained during migration to design-system components. */
import React, { useMemo, useCallback, useRef, useEffect } from "react";
import {
  PlaygroundProvider,
  usePlaygroundContext,
} from "../context/PlaygroundProvider";
import { SaveToPromptButton } from "./SaveToPromptButton";
import { SourcePromptHeading } from "./SourcePromptHeading";
import { Button } from "@/src/components/ui/button";
import { Plus, Save, X } from "@langfuse/icons";
import { PopoverTrigger } from "@/src/components/ui/popover";
import { MULTI_WINDOW_CONFIG, type MultiWindowState } from "../types";
import { ModelParameters } from "@/src/components/ModelParameters";
import { Messages } from "@/src/features/playground/page/components/Messages";
import { ConfigurationDropdowns } from "@/src/features/playground/page/components/ConfigurationDropdowns";
import { useMessageSearchActions } from "@/src/components/ChatMessages/messageSearch/MessageSearchProvider";
import { Tooltip } from "@/src/components/design-system/Tooltip/Tooltip";
import { useIsMobile } from "@/src/hooks/use-mobile";
import { getMessagesFingerprint } from "@/src/features/playground/page/utils/messagesFingerprint";

/**
 * MultiWindowPlayground Component
 *
 * Container component that renders multiple playground windows for side-by-side
 * prompt comparison and testing. Receives window state and management functions
 * from the parent page component.
 *
 * Key Features:
 * - Responsive layout with horizontal scrolling
 * - Window-specific state isolation
 * - Equal-width distribution with minimum width constraints
 * - Individual window controls (save, copy, close)
 * - Window state copying for rapid iteration
 *
 * Architecture:
 * - Receives window state from parent (page-level management)
 * - Each window gets its own PlaygroundProvider with unique windowId
 * - State copying handled by parent component through hooks
 * - Clean separation of concerns with parent handling global actions
 */

interface MultiWindowPlaygroundProps {
  windowState: MultiWindowState;
  onRemoveWindow: (windowId: string) => void;
  onAddWindow: (sourceWindowId?: string) => void;
}

export default function MultiWindowPlayground({
  windowState,
  onRemoveWindow,
  onAddWindow,
}: MultiWindowPlaygroundProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const prevWindowCountRef = useRef(windowState.windowIds.length);
  const isMobile = useIsMobile();

  /**
   * Calculate responsive window width based on screen size and window count
   * Ensures minimum width while distributing available space equally
   */
  const windowWidth = useMemo(() => {
    const minWidth = MULTI_WINDOW_CONFIG.MIN_WINDOW_WIDTH;
    const windowCount = windowState.windowIds.length;

    // Calculate ideal width: 100% divided by number of windows
    const idealWidth = `${100 / windowCount}%`;

    // Use CSS minmax to ensure minimum width is respected
    return `minmax(${minWidth}px, ${idealWidth})`;
  }, [windowState.windowIds.length]);

  /**
   * Auto-scroll to the right when a new window is added (not removed)
   */
  useEffect(() => {
    const currentCount = windowState.windowIds.length;
    const prevCount = prevWindowCountRef.current;

    if (currentCount > prevCount && containerRef.current) {
      containerRef.current.scrollTo({
        left: containerRef.current.scrollWidth,
        behavior: "smooth",
      });
    }

    prevWindowCountRef.current = currentCount;
  }, [windowState.windowIds.length]);

  /**
   * Handle copying a specific window to create a new window
   * This is called when the individual window "Copy" button is clicked
   *
   * @param sourceWindowId - The window ID to copy from
   */
  const handleCopyWindow = useCallback(
    (sourceWindowId: string) => {
      onAddWindow(sourceWindowId);
    },
    [onAddWindow],
  );

  const firstWindowId = windowState.windowIds[0];
  if (!firstWindowId) return null;

  return (
    <div
      ref={containerRef}
      className="flex h-full flex-1 overflow-x-auto md:grid"
      style={{
        gridAutoFlow: "column",
        gridAutoColumns: windowWidth,
        gap: "1rem",
        padding: "1rem",
        scrollBehavior: "smooth",
      }}
    >
      {windowState.windowIds.map((windowId, index) => {
        const isFirstWindow = index === 0;

        return (
          <div
            key={windowId}
            className={isFirstWindow ? "flex-1" : "hidden md:block"}
          >
            <PlaygroundProvider windowId={windowId}>
              <PlaygroundWindowContent
                windowId={windowId}
                onRemove={onRemoveWindow}
                onCopy={handleCopyWindow}
                canRemove={windowState.windowIds.length > 1}
                isMobile={isMobile}
              />
            </PlaygroundProvider>
          </div>
        );
      })}
    </div>
  );
}

/**
 * Inner component that has access to the PlaygroundProvider context
 */
function PlaygroundWindowContent({
  windowId,
  onRemove,
  onCopy,
  canRemove,
  isMobile,
}: {
  windowId: string;
  onRemove: (windowId: string) => void;
  onCopy: (windowId: string) => void;
  canRemove: boolean;
  isMobile?: boolean;
}) {
  const playgroundContext = usePlaygroundContext();
  const { registerPageTarget, unregisterPageTarget } =
    useMessageSearchActions();
  const windowContainerRef = useRef<HTMLDivElement | null>(null);
  const { messages, sourcePrompt } = playgroundContext;

  const isSourcePromtEdited = useMemo(
    () =>
      Boolean(sourcePrompt) &&
      getMessagesFingerprint(messages) !==
        sourcePrompt?.initialMessagesFingerprint,
    [messages, sourcePrompt],
  );

  const handleRemove = useCallback(() => {
    onRemove(windowId);
  }, [windowId, onRemove]);

  const handleCopy = useCallback(() => {
    onCopy(windowId);
  }, [windowId, onCopy]);

  useEffect(() => {
    registerPageTarget(windowId, {
      pageRef: windowContainerRef,
    });

    return () => {
      unregisterPageTarget(windowId);
    };
  }, [registerPageTarget, unregisterPageTarget, windowId]);

  return (
    <div
      ref={windowContainerRef}
      className="playground-window bg-background @container flex h-full min-w-0 flex-col rounded-lg border shadow-xs"
    >
      <div className="bg-muted/50 shrink-0 border-b">
        <div className="relative flex items-center py-1 pr-32 pl-3 @xl:pr-96">
          <div className="flex items-center gap-2">
            <ModelParameters {...playgroundContext} layout="compact" />
          </div>

          <div className="absolute top-1/2 right-3 flex -translate-y-1/2 items-center gap-2">
            <SaveToPromptButton>
              <Tooltip label="Save as prompt" delay={300}>
                {({ getTriggerProps }) => (
                  <PopoverTrigger asChild>
                    <Button
                      {...getTriggerProps()}
                      variant="outline"
                      className="h-7 gap-1.5 px-2.5 text-xs @xl:hidden"
                    >
                      <Save size="base" color="default" />
                      <span className="sr-only">Save as prompt</span>
                    </Button>
                  </PopoverTrigger>
                )}
              </Tooltip>
              <PopoverTrigger asChild>
                <Button
                  variant="outline"
                  className="hidden h-7 gap-1.5 px-2.5 text-xs @xl:flex"
                >
                  <Save size="base" color="default" />
                  <span>Save as prompt</span>
                </Button>
              </PopoverTrigger>
            </SaveToPromptButton>

            {/* Hide copy button on mobile */}
            {!isMobile && (
              <>
                <Tooltip label="New split window" delay={300}>
                  {({ getTriggerProps }) => (
                    <Button
                      {...getTriggerProps()}
                      variant="outline"
                      onClick={handleCopy}
                      className="h-7 gap-1.5 px-2.5 text-xs @xl:hidden"
                    >
                      <Plus size="base" color="default" />
                      <span className="sr-only">New split window</span>
                    </Button>
                  )}
                </Tooltip>
                <Button
                  variant="outline"
                  onClick={handleCopy}
                  className="hidden h-7 gap-1.5 px-2.5 text-xs @xl:flex"
                >
                  <Plus size="base" color="default" />
                  <span>New split window</span>
                </Button>
              </>
            )}
            {canRemove && (
              <Tooltip label="Remove window" delay={300}>
                {({ getTriggerProps }) => (
                  <Button
                    {...getTriggerProps()}
                    variant="ghost"
                    onClick={handleRemove}
                    className="hover:bg-destructive/10 hover:text-destructive h-6 w-6 p-0"
                  >
                    <X size="base" />
                    <span className="sr-only">Remove window</span>
                  </Button>
                )}
              </Tooltip>
            )}
          </div>
        </div>
      </div>

      {/* Window Content */}
      <div className="flex-1 overflow-hidden">
        <div className="flex h-full flex-col">
          <ConfigurationDropdowns />

          <div className="relative flex-1 overflow-auto p-4">
            {playgroundContext.sourcePrompt && (
              <div className="absolute top-1 flex max-w-[calc(100%-4rem)] justify-end">
                <SourcePromptHeading
                  sourcePrompt={playgroundContext.sourcePrompt}
                  isEdited={isSourcePromtEdited}
                />
              </div>
            )}
            <Messages {...playgroundContext} />
          </div>
        </div>
      </div>
    </div>
  );
}
