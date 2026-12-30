import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ClipboardProvider } from "@/src/context/ClipboardContext/ClipboardProvider";
import { useLogViewDownload } from "./useLogViewDownload";
import {
  type LoadAllObservationIOResult,
  type ObservationIOData,
} from "./useLogViewAllObservationsIO";

const { toastCustom, toastWarning, toastError, reportError } = vi.hoisted(
  () => ({
    toastCustom: vi.fn(),
    toastWarning: vi.fn(),
    toastError: vi.fn(),
    reportError: vi.fn(),
  }),
);

vi.mock("sonner", () => ({
  toast: {
    custom: toastCustom,
    dismiss: vi.fn(),
    warning: toastWarning,
    error: toastError,
  },
}));

vi.mock("@/src/utils/reportError", () => ({
  reportError,
}));

// Escaped Japanese as ingested via the Python SDK's ensure_ascii=True.
const observations: ObservationIOData[] = [
  {
    id: "obs-1",
    type: "GENERATION",
    name: "generation",
    startTime: new Date("2026-01-01T00:00:00.000Z"),
    depth: 0,
    input: '{"question":"\\u3053\\u3093\\u306b\\u3061\\u306f"}',
    output: "\\u3042\\u308a\\u304c\\u3068\\u3046",
  },
];

function renderDownloadHook(overrides?: {
  isCacheOnly?: boolean;
  allObservationsData?: ObservationIOData[] | null;
  loadAllData?: () => Promise<LoadAllObservationIOResult>;
}) {
  return renderHook(
    () =>
      useLogViewDownload({
        isCacheOnly: overrides?.isCacheOnly ?? false,
        allObservationsData:
          overrides && "allObservationsData" in overrides
            ? (overrides.allObservationsData ?? null)
            : observations,
        isLoadingAllData: false,
        failedObservationIds: [],
        loadAllData:
          overrides?.loadAllData ??
          (async () => ({ data: observations, failedObservationIds: [] })),
        buildDataFromCache: () => observations,
      }),
    { wrapper: ClipboardProvider },
  );
}

describe("useLogViewDownload", () => {
  const originalClipboard = navigator.clipboard;
  const writeText = vi.fn();

  beforeEach(() => {
    vi.clearAllMocks();
    writeText.mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText },
    });
  });

  afterEach(() => {
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: originalClipboard,
    });
  });

  it("decodes \\uXXXX escapes in the copied JSON and confirms in place without a toast", async () => {
    const { result } = renderDownloadHook();

    await act(async () => {
      await result.current.handleCopyJson();
    });

    expect(writeText).toHaveBeenCalledTimes(1);
    const copied = writeText.mock.calls[0]?.[0] as string;
    expect(copied).toContain("こんにちは");
    expect(copied).toContain("ありがとう");
    expect(copied).not.toContain("\\u3053");
    expect(result.current.copyStatus.kind).toBe("copied");
    expect(toastCustom).not.toHaveBeenCalled();
  });

  it("reports failure inline without toasting when clipboard write rejects", async () => {
    writeText.mockRejectedValueOnce(new Error("permission denied"));
    const { result } = renderDownloadHook();

    await act(async () => {
      await result.current.handleCopyJson();
    });

    expect(result.current.copyStatus.kind).toBe("failed");
    expect(reportError).not.toHaveBeenCalled();
    expect(toastCustom).not.toHaveBeenCalled();
    expect(toastError).not.toHaveBeenCalled();
  });

  it("reports failure inline without toasting when loading observations rejects", async () => {
    const loadError = new Error("network error");
    const { result } = renderDownloadHook({
      allObservationsData: null,
      loadAllData: vi.fn().mockRejectedValue(loadError),
    });

    await act(async () => {
      await result.current.handleCopyJson();
    });

    expect(writeText).not.toHaveBeenCalled();
    expect(result.current.copyStatus.kind).toBe("failed");
    expect(reportError).toHaveBeenCalledWith(loadError, { area: "trace-log" });
    expect(toastCustom).not.toHaveBeenCalled();
    expect(toastError).not.toHaveBeenCalled();
  });

  it("warns on the first copy when loadAllData returns partial failures", async () => {
    const { result } = renderDownloadHook({
      allObservationsData: null,
      loadAllData: vi.fn().mockResolvedValue({
        data: observations,
        failedObservationIds: ["obs-missing"],
      }),
    });

    await act(async () => {
      await result.current.handleCopyJson();
    });

    expect(writeText).toHaveBeenCalledTimes(1);
    expect(toastWarning).toHaveBeenCalledTimes(1);
  });
});
