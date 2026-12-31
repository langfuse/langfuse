import { act, renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import {
  getPlaygroundEventBus,
  useWindowCoordination,
  useWindowExecutionStatus,
} from "./useWindowCoordination";
import { PLAYGROUND_EVENTS, type PlaygroundHandle } from "../types";

const createHandle = ({
  hasModel = true,
  hasContent = false,
  isStreaming = false,
}: {
  hasModel?: boolean;
  hasContent?: boolean;
  isStreaming?: boolean;
} = {}): PlaygroundHandle => ({
  handleSubmit: vi.fn().mockResolvedValue(undefined),
  stopExecution: vi.fn(),
  getIsStreaming: () => isStreaming,
  hasModelConfigured: () => hasModel,
  hasContent: () => hasContent,
});

describe("useWindowCoordination", () => {
  it("updates the rendered status as streams end without another Run All state change", () => {
    const { result, unmount } = renderHook(useWindowCoordination);
    const streaming = new Set(["first", "second"]);
    const finish = (id: string) => {
      act(() => {
        streaming.delete(id);
        getPlaygroundEventBus().dispatchEvent(
          new Event(PLAYGROUND_EVENTS.WINDOW_EXECUTION_STATE_CHANGE),
        );
      });
    };

    act(() => {
      for (const id of streaming) {
        result.current.registerWindow(id, {
          ...createHandle(),
          getIsStreaming: () => streaming.has(id),
        });
      }
    });
    const header = renderHook(useWindowExecutionStatus);
    try {
      expect(header.result.current).toBe("Executing all 2 windows");
      finish("first");
      expect(header.result.current).toBe("Executing 1 of 2 windows");
      finish("second");
      expect(header.result.current).toBeNull();
    } finally {
      header.unmount();
      act(() => {
        result.current.unregisterWindow("first");
        result.current.unregisterWindow("second");
      });
      unmount();
    }
  });

  it("tracks hasAnyContent across windows as handles register, update, and unregister", () => {
    const { result: coordinator, unmount: unmountCoordinator } = renderHook(
      () => useWindowCoordination(),
    );
    const { result: windowHook, unmount: unmountWindow } = renderHook(() =>
      useWindowCoordination(),
    );

    try {
      act(() => {
        windowHook.current.registerWindow(
          "win-1",
          createHandle({ hasContent: false }),
        );
      });

      expect(coordinator.current.hasAnyModelConfigured).toBe(true);
      expect(coordinator.current.hasAnyContent).toBe(false);

      act(() => {
        windowHook.current.registerWindow(
          "win-1",
          createHandle({ hasContent: true }),
        );
      });

      expect(coordinator.current.hasAnyContent).toBe(true);

      act(() => {
        windowHook.current.unregisterWindow("win-1");
      });

      expect(coordinator.current.hasAnyContent).toBe(false);
    } finally {
      act(() => {
        windowHook.current.unregisterWindow("win-1");
      });
      unmountWindow();
      unmountCoordinator();
    }
  });
});
