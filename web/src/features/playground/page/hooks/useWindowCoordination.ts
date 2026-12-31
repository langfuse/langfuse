import { useCallback, useRef, useState, useSyncExternalStore } from "react";
import {
  type PlaygroundHandle,
  type WindowCoordinationReturn,
  PLAYGROUND_EVENTS,
} from "../types";

/**
 * Playground window registry for coordinating actions across multiple playground windows
 * This Map stores references to all active playground windows and their handles
 * Key: windowId, Value: PlaygroundHandle interface
 */
const playgroundWindowRegistry = new Map<string, PlaygroundHandle>();

/**
 * Playground event bus for coordinating actions across playground windows
 * Uses the native EventTarget API for performance and simplicity
 */
const playgroundEventBus = new EventTarget();

const WINDOW_REGISTRY_EVENTS = [
  PLAYGROUND_EVENTS.WINDOW_REGISTERED,
  PLAYGROUND_EVENTS.WINDOW_UNREGISTERED,
  PLAYGROUND_EVENTS.WINDOW_MODEL_CONFIG_CHANGE,
  PLAYGROUND_EVENTS.WINDOW_EXECUTION_STATE_CHANGE,
] as const;

const subscribeToWindowRegistry = (onStoreChange: () => void) => {
  for (const eventName of WINDOW_REGISTRY_EVENTS) {
    playgroundEventBus.addEventListener(eventName, onStoreChange);
  }

  return () => {
    for (const eventName of WINDOW_REGISTRY_EVENTS) {
      playgroundEventBus.removeEventListener(eventName, onStoreChange);
    }
  };
};

const getHasAnyModelConfiguredSnapshot = () =>
  Array.from(playgroundWindowRegistry.values()).some((handle) =>
    handle.hasModelConfigured(),
  );

const getHasAnyContentSnapshot = () =>
  Array.from(playgroundWindowRegistry.values()).some((handle) =>
    handle.hasContent(),
  );

const getServerSnapshotFalse = () => false;

const getExecutionStatusSnapshot = () => {
  const total = playgroundWindowRegistry.size;
  const active = Array.from(playgroundWindowRegistry.values()).filter(
    (handle) => handle.getIsStreaming(),
  ).length;

  if (!active) return null;
  return active === total
    ? `Executing all ${total} windows`
    : `Executing ${active} of ${total} windows`;
};

// Only the page header needs to re-render when the number of streams changes.
export const useWindowExecutionStatus = () =>
  useSyncExternalStore(
    subscribeToWindowRegistry,
    getExecutionStatusSnapshot,
    () => null,
  );

/**
 * Hook for managing global coordination between multiple playground windows
 * Provides functions to register/unregister windows and execute global actions
 *
 * Key features:
 * - Window registration/unregistration
 * - Parallel execution of all windows
 * - Global stop functionality
 * - Event-based coordination
 *
 * @returns WindowCoordinationReturn interface with coordination functions
 */
export const useWindowCoordination = (): WindowCoordinationReturn => {
  const [isExecutingAll, setIsExecutingAll] = useState(false);
  const executionTimeoutRef = useRef<NodeJS.Timeout | null>(null);

  const hasAnyModelConfigured = useSyncExternalStore(
    subscribeToWindowRegistry,
    getHasAnyModelConfiguredSnapshot,
    getServerSnapshotFalse,
  );
  const hasAnyContent = useSyncExternalStore(
    subscribeToWindowRegistry,
    getHasAnyContentSnapshot,
    getServerSnapshotFalse,
  );

  /**
   * Register a playground window with the global coordination system
   * Adds the window to the registry and dispatches a registration event
   *
   * @param windowId - Unique identifier for the window
   * @param handle - PlaygroundHandle interface for the window
   */
  const registerWindow = useCallback(
    (windowId: string, handle: PlaygroundHandle) => {
      playgroundWindowRegistry.set(windowId, handle);

      // Dispatch registration event for potential listeners
      playgroundEventBus.dispatchEvent(
        new CustomEvent(PLAYGROUND_EVENTS.WINDOW_REGISTERED, {
          detail: { windowId },
        }),
      );
    },
    [],
  );

  /**
   * Unregister a playground window from the global coordination system
   * Removes the window from the registry and dispatches an unregistration event
   *
   * @param windowId - Unique identifier for the window to remove
   */
  const unregisterWindow = useCallback((windowId: string) => {
    const wasRegistered = playgroundWindowRegistry.has(windowId);
    playgroundWindowRegistry.delete(windowId);

    if (wasRegistered) {
      // Dispatch unregistration event for potential listeners
      playgroundEventBus.dispatchEvent(
        new CustomEvent(PLAYGROUND_EVENTS.WINDOW_UNREGISTERED, {
          detail: { windowId },
        }),
      );
    }
  }, []);

  /**
   * Execute all registered playground windows in parallel
   * Dispatches execute-all event to all windows and manages global execution state
   */
  const executeAllWindows = useCallback(() => {
    const registeredWindows = Array.from(playgroundWindowRegistry.values());

    if (registeredWindows.length === 0) {
      return;
    }

    // Check if any windows are already executing
    const alreadyExecuting = registeredWindows.some((handle) =>
      handle.getIsStreaming(),
    );
    if (alreadyExecuting) {
      return;
    }

    // Check if any window has a model configured
    const hasModel = registeredWindows.some((handle) =>
      handle.hasModelConfigured(),
    );
    if (!hasModel) {
      // Don't show error toast - the UI already shows a clear alert banner
      return;
    }

    if (!registeredWindows.some((handle) => handle.hasContent())) {
      return;
    }

    playgroundEventBus.dispatchEvent(
      new CustomEvent(PLAYGROUND_EVENTS.EXECUTE_ALL),
    );

    // Check after a short delay if any windows started executing
    setTimeout(() => {
      const anyExecuting = Array.from(playgroundWindowRegistry.values()).some(
        (handle) => handle.getIsStreaming(),
      );

      if (!anyExecuting) {
        setIsExecutingAll(false);
      } else {
        // At least one window is executing, set global state
        setIsExecutingAll(true);

        // Clear any existing timeout
        if (executionTimeoutRef.current) {
          clearTimeout(executionTimeoutRef.current);
        }

        // Set a timeout to reset the execution state
        // This provides a fallback in case some windows don't respond
        executionTimeoutRef.current = setTimeout(() => {
          setIsExecutingAll(false);
        }, 30000); // 30 second timeout

        // Monitor execution completion
        const checkExecutionCompletion = () => {
          const stillExecuting = Array.from(
            playgroundWindowRegistry.values(),
          ).some((handle) => handle.getIsStreaming());

          if (!stillExecuting) {
            setIsExecutingAll(false);
            if (executionTimeoutRef.current) {
              clearTimeout(executionTimeoutRef.current);
              executionTimeoutRef.current = null;
            }
          } else {
            // Check again in a short interval
            setTimeout(checkExecutionCompletion, 500);
          }
        };

        // Start monitoring after a short delay to allow windows to start
        setTimeout(checkExecutionCompletion, 1000);
      }
    }, 500); // Check after 500ms
  }, []);

  /**
   * Stop all currently executing playground windows
   * Dispatches stop-all event to all windows and resets global execution state
   */
  const stopAllWindows = useCallback(() => {
    setIsExecutingAll(false);

    // Clear any existing timeout
    if (executionTimeoutRef.current) {
      clearTimeout(executionTimeoutRef.current);
      executionTimeoutRef.current = null;
    }

    // Dispatch stop-all event
    playgroundEventBus.dispatchEvent(
      new CustomEvent(PLAYGROUND_EVENTS.STOP_ALL),
    );
  }, []);

  return {
    registerWindow,
    unregisterWindow,
    executeAllWindows,
    stopAllWindows,
    isExecutingAll,
    hasAnyModelConfigured,
    hasAnyContent,
  };
};

/**
 * Utility function to get the playground event bus
 * Useful for advanced coordination scenarios and testing
 *
 * @returns EventTarget instance
 */
export const getPlaygroundEventBus = (): EventTarget => {
  return playgroundEventBus;
};
