import { act, renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { useWindowCoordination } from "./useWindowCoordination";
import { type PlaygroundHandle } from "../types";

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
