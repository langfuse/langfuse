import { act, renderHook } from "@testing-library/react";
import { ClipboardProvider } from "@/src/context/ClipboardContext/ClipboardProvider";
import { useCopyToClipboard } from "@/src/hooks/useCopyToClipboard.pure";

describe("useCopyToClipboard", () => {
  const originalClipboard = navigator.clipboard;

  beforeEach(() => {
    vi.useFakeTimers();
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: {
        writeText: vi.fn().mockResolvedValue(undefined),
      },
    });
  });

  afterEach(() => {
    act(() => {
      vi.runOnlyPendingTimers();
    });
    vi.useRealTimers();
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: originalClipboard,
    });
  });

  it("copies the provided text and exposes a temporary success state", async () => {
    const { result } = renderHook(
      () => useCopyToClipboard({ successDuration: 500 }),
      { wrapper: ClipboardProvider },
    );

    expect(result.current.isCopied).toBe(false);

    await act(async () => {
      await result.current.copy("pk-lf-test");
    });

    expect(result.current.isCopied).toBe(true);

    act(() => {
      vi.advanceTimersByTime(499);
    });

    expect(result.current.isCopied).toBe(true);

    act(() => {
      vi.advanceTimersByTime(1);
    });

    expect(result.current.isCopied).toBe(false);

    await act(async () => {
      await result.current.copy("pk-lf-test");
    });

    expect(result.current.isCopied).toBe(true);
  });

  it("does not report success when the clipboard write is rejected", async () => {
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: {
        writeText: vi.fn().mockRejectedValue(new Error("permission denied")),
      },
    });
    const { result } = renderHook(() => useCopyToClipboard(), {
      wrapper: ClipboardProvider,
    });

    await act(async () => {
      await expect(result.current.copy("sk-lf-secret")).rejects.toThrow(
        "permission denied",
      );
    });

    expect(result.current.isCopied).toBe(false);
  });

  it("tracks consecutive successes and clears success on a failed retry", async () => {
    const { result } = renderHook(() => useCopyToClipboard(), {
      wrapper: ClipboardProvider,
    });

    await act(async () => {
      await result.current.copy("project-example");
    });
    expect(result.current.copyStatus).toEqual({
      kind: "copied",
      consecutiveSuccesses: 1,
    });

    await act(async () => {
      await result.current.copy("project-example");
    });
    expect(result.current.copyStatus).toEqual({
      kind: "copied",
      consecutiveSuccesses: 2,
    });

    vi.mocked(navigator.clipboard.writeText).mockRejectedValueOnce(
      new Error("permission denied"),
    );
    await act(async () => {
      await expect(result.current.copy("project-example")).rejects.toThrow(
        "permission denied",
      );
    });
    expect(result.current.isCopied).toBe(false);
    expect(result.current.copyStatus.kind).toBe("failed");

    act(() => {
      vi.advanceTimersByTime(1_000);
    });
    expect(result.current.copyStatus.kind).toBe("failed");

    await act(async () => {
      await result.current.copy("project-example");
    });
    expect(result.current.copyStatus).toEqual({
      kind: "copied",
      consecutiveSuccesses: 1,
    });
  });

  it("falls back to plain text when the browser rejects a rich clipboard write", async () => {
    const write = vi.fn().mockRejectedValue(new Error("unsupported type"));
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { write, writeText },
    });
    vi.stubGlobal("ClipboardItem", class ClipboardItemStub {});

    const { result } = renderHook(
      () => useCopyToClipboard({ successDuration: 500 }),
      { wrapper: ClipboardProvider },
    );

    await act(async () => {
      await result.current.copyRich({
        text: "The reranker is the bottleneck.",
        html: "<p>The reranker is the bottleneck.</p>",
      });
    });

    // The success state is only honest because the plain-text write landed.
    expect(write).toHaveBeenCalledOnce();
    expect(writeText).toHaveBeenCalledWith("The reranker is the bottleneck.");
    expect(result.current.isCopied).toBe(true);

    vi.unstubAllGlobals();
  });

  it("keeps the active copied state across rerenders and preserves the original timeout", async () => {
    const { result, rerender } = renderHook(
      ({ successDuration }) => useCopyToClipboard({ successDuration }),
      {
        initialProps: { successDuration: 500 },
        wrapper: ClipboardProvider,
      },
    );

    await act(async () => {
      await result.current.copy("first");
    });

    expect(result.current.isCopied).toBe(true);

    rerender({ successDuration: 2_000 });

    expect(result.current.isCopied).toBe(true);

    act(() => {
      vi.advanceTimersByTime(499);
    });

    expect(result.current.isCopied).toBe(true);

    act(() => {
      vi.advanceTimersByTime(1);
    });

    expect(result.current.isCopied).toBe(false);
  });
});
