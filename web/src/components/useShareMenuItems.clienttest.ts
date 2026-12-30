import { act, renderHook } from "@testing-library/react";
import { Check, Link } from "@langfuse/icons";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ClipboardProvider } from "@/src/context/ClipboardContext/ClipboardProvider";
import { useShareMenuItems } from "@/src/components/useShareMenuItems";

const { publishToggle, showSuccessToast } = vi.hoisted(() => ({
  publishToggle: vi.fn(() => Promise.resolve()),
  showSuccessToast: vi.fn(),
}));

vi.mock("@/src/components/usePublishObject", () => ({
  getShareUrl: (shareUrl?: string) =>
    shareUrl ? `https://example.com${shareUrl}` : "https://example.com/current",
  usePublishObject: () => ({
    hasAccess: true,
    isPending: false,
    sharingDisabledReason: null,
    toggle: publishToggle,
  }),
}));

vi.mock("@/src/features/posthog-analytics/usePostHogClientCapture", () => ({
  usePostHogClientCapture: () => vi.fn(),
}));

vi.mock("@/src/features/notifications/showSuccessToast", () => ({
  showSuccessToast,
}));

describe("useShareMenuItems", () => {
  const originalClipboard = navigator.clipboard;

  beforeEach(() => {
    vi.useFakeTimers();
    vi.clearAllMocks();
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: {
        writeText: vi.fn().mockResolvedValue(undefined),
      },
    });
  });

  afterEach(() => {
    vi.runOnlyPendingTimers();
    vi.useRealTimers();
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: originalClipboard,
    });
  });

  it("confirms Link copied in place without a toast when enabling public sharing", async () => {
    let confirmShare: (() => void) | undefined;
    const openShareDialog = vi.fn(
      ({ onConfirm }: { onConfirm: () => void }) => {
        confirmShare = onConfirm;
      },
    );

    const { result, rerender } = renderHook(
      ({ isPublic }) =>
        useShareMenuItems({
          kind: "trace",
          projectId: "project-1",
          objectId: "trace-1",
          isPublic,
          shareUrl: "/project/project-1/traces/trace-1",
          openShareDialog,
        }),
      {
        initialProps: { isPublic: false },
        wrapper: ClipboardProvider,
      },
    );

    const makePublic = result.current.find((item) => item.id === "share");
    if (makePublic?.type !== "item") throw new Error("Expected Make Public");
    makePublic.onClick?.();

    await act(async () => {
      confirmShare?.();
      await Promise.resolve();
    });

    rerender({ isPublic: true });

    expect(navigator.clipboard.writeText).toHaveBeenCalledWith(
      "https://example.com/project/project-1/traces/trace-1",
    );
    expect(showSuccessToast).not.toHaveBeenCalled();

    const copyItem = result.current.find(
      (item) => item.id === "copy-share-link",
    );
    expect(copyItem).toMatchObject({
      type: "item",
      title: "Link copied",
      icon: Check,
    });

    act(() => {
      vi.advanceTimersByTime(2_000);
    });

    expect(
      result.current.find((item) => item.id === "copy-share-link"),
    ).toMatchObject({
      type: "item",
      title: "Copy share link",
      icon: Link,
    });
  });

  it("shows an inline failure hint when copying the share link fails", async () => {
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: {
        writeText: vi.fn().mockRejectedValue(new Error("permission denied")),
      },
    });

    const { result } = renderHook(
      () =>
        useShareMenuItems({
          kind: "trace",
          projectId: "project-1",
          objectId: "trace-1",
          isPublic: true,
          shareUrl: "/project/project-1/traces/trace-1",
          openShareDialog: vi.fn(),
        }),
      { wrapper: ClipboardProvider },
    );

    const copyItem = result.current.find(
      (item) => item.id === "copy-share-link",
    );
    if (copyItem?.type !== "item") throw new Error("Expected copy item");

    let clickResult: unknown;
    await act(async () => {
      clickResult = copyItem.onClick?.();
      await Promise.resolve();
    });

    expect(clickResult).toBe(false);

    expect(showSuccessToast).not.toHaveBeenCalled();
    expect(
      result.current.find((item) => item.id === "copy-share-link"),
    ).toMatchObject({
      type: "item",
      title: "Couldn't copy link",
      description: "Clipboard unavailable",
      icon: Link,
    });
  });
});
