import { act, renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { TRACE_DOWNLOAD_OMIT_LARGE_FIELDS_THRESHOLD } from "@/src/features/traces/constants/traceDownloadConfig";
import { useDownloadTraceAsJson } from "@/src/features/traces/hooks/useDownloadTraceAsJson";
import { type ObservationReturnTypeWithMetadata } from "@/src/server/api/routers/traces";

const mocks = vi.hoisted(() => ({
  isV4: true,
  showToast: vi.fn(),
  downloadServerTraceAsJson: vi.fn(),
  downloadLegacyTraceAsJson: vi.fn(),
}));

vi.mock("use-query-params", () => ({
  StringParam: {},
  useQueryParam: () => [undefined],
}));

vi.mock("@/src/features/events/hooks/useReadPath", () => ({
  useReadPath: () => ({ isV4: mocks.isV4 }),
}));

vi.mock("@/src/features/posthog-analytics/usePostHogClientCapture", () => ({
  usePostHogClientCapture: () => vi.fn(),
}));

vi.mock("@/src/features/notifications/showToast", () => ({
  showToast: (...args: unknown[]) => mocks.showToast(...args),
}));

vi.mock("@/src/features/traces/fns/downloadTrace", () => ({
  downloadServerTraceAsJson: (...args: unknown[]) =>
    mocks.downloadServerTraceAsJson(...args),
  downloadLegacyTraceAsJson: (...args: unknown[]) =>
    mocks.downloadLegacyTraceAsJson(...args),
}));

vi.mock("@/src/features/traces/hooks/useSelectedObservation", () => ({
  useSelectedObservation: () => ({ kind: "trace" }),
}));

const makeObservations = (count: number) =>
  Array.from(
    { length: count },
    (_, i) =>
      ({
        id: `obs-${i}`,
        traceId: "trace-1",
      }) as unknown as ObservationReturnTypeWithMetadata,
  );

describe("useDownloadTraceAsJson", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.isV4 = true;
    mocks.downloadServerTraceAsJson.mockResolvedValue(undefined);
  });

  it("reports omitsLargeFields on v4 traces at or above the threshold without showing a warning toast", async () => {
    const { result } = renderHook(() =>
      useDownloadTraceAsJson({
        trace: { id: "trace-1", projectId: "proj-1" },
        observations: makeObservations(
          TRACE_DOWNLOAD_OMIT_LARGE_FIELDS_THRESHOLD,
        ),
        traceContext: "fullscreen",
      }),
    );

    expect(result.current.omitsLargeFields).toBe(true);

    await act(async () => {
      await result.current.handleDownload();
    });

    expect(mocks.downloadServerTraceAsJson).toHaveBeenCalledWith({
      traceId: "trace-1",
      projectId: "proj-1",
    });
    expect(mocks.showToast).not.toHaveBeenCalled();
  });

  it("does not report omitsLargeFields below the threshold or on v3", () => {
    const { result: belowResult } = renderHook(() =>
      useDownloadTraceAsJson({
        trace: { id: "trace-1", projectId: "proj-1" },
        observations: makeObservations(
          TRACE_DOWNLOAD_OMIT_LARGE_FIELDS_THRESHOLD - 1,
        ),
        traceContext: "fullscreen",
      }),
    );
    expect(belowResult.current.omitsLargeFields).toBe(false);

    mocks.isV4 = false;
    const { result: legacyResult } = renderHook(() =>
      useDownloadTraceAsJson({
        trace: { id: "trace-1", projectId: "proj-1" },
        observations: makeObservations(
          TRACE_DOWNLOAD_OMIT_LARGE_FIELDS_THRESHOLD,
        ),
        traceContext: "fullscreen",
      }),
    );
    expect(legacyResult.current.omitsLargeFields).toBe(false);
  });

  it("keeps the error toast when downloading fails", async () => {
    mocks.downloadServerTraceAsJson.mockRejectedValue(
      new Error("Download failed"),
    );

    const { result } = renderHook(() =>
      useDownloadTraceAsJson({
        trace: { id: "trace-1", projectId: "proj-1" },
        observations: makeObservations(2),
        traceContext: "fullscreen",
      }),
    );

    await act(async () => {
      await result.current.handleDownload();
    });

    expect(mocks.showToast).toHaveBeenCalledWith(
      expect.objectContaining({
        type: "ERROR",
        title: "Download failed",
      }),
    );
  });
});
