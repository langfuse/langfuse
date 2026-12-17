import { act, renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { useWindowCoordination } from "./useWindowCoordination";
import { type PlaygroundHandle } from "../types";

const { mockShowErrorToast } = vi.hoisted(() => ({
  mockShowErrorToast: vi.fn(),
}));

vi.mock("@/src/features/notifications/showErrorToast", () => ({
  showErrorToast: (...args: unknown[]) => mockShowErrorToast(...args),
}));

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
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("tracks hasAnyContent across windows and does not toast when running with no content", () => {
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
        coordinator.current.executeAllWindows();
      });

      expect(mockShowErrorToast).not.toHaveBeenCalled();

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
