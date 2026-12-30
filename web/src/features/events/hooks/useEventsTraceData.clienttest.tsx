import { renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { useEventsTraceData } from "@/src/features/events/hooks/useEventsTraceData";

const { mockByTraceId, mockBatchIO, mockScoresForTrace } = vi.hoisted(() => ({
  mockByTraceId: vi.fn(),
  mockBatchIO: vi.fn(),
  mockScoresForTrace: vi.fn(),
}));

vi.mock("@/src/utils/api", () => ({
  sendAsPostOption: {},
  shouldRetryResourceQuery: vi.fn(),
  api: {
    events: {
      byTraceId: {
        useQuery: (input: unknown, options: unknown) =>
          mockByTraceId(input, options),
      },
      batchIO: {
        useQuery: (input: unknown, options: unknown) =>
          mockBatchIO(input, options),
      },
      scoresForTrace: {
        useQuery: (input: unknown, options: unknown) =>
          mockScoresForTrace(input, options),
      },
    },
  },
}));

const date = new Date("2024-01-01T00:00:00.000Z");
const observation = (id: string) => ({
  id,
  projectId: "p",
  environment: "default",
  type: "SPAN",
  name: id,
  startTime: date,
  endTime: null,
  parentObservationId: null,
  metadata: "{}",
  tags: [],
  traceTags: [],
  bookmarked: false,
  public: false,
  release: null,
  version: null,
  userId: null,
  sessionId: null,
  createdAt: date,
  updatedAt: date,
});

const events = (
  rootId: string,
  isPlaceholderData: boolean,
  maxObservationsPerTrace = 100,
) => ({
  data: {
    observations: [observation(rootId)],
    cutoffObservationsAfterMaxCount: false,
    maxObservationsPerTrace,
  },
  isLoading: false,
  isError: false,
  isFetching: false,
  error: null,
  isPlaceholderData,
  refetch: vi.fn(),
});

const scores = (isPlaceholderData: boolean) => ({
  data: [],
  isLoading: false,
  isError: false,
  error: null,
  isPlaceholderData,
  refetch: vi.fn(),
});

const batchIOEnabled = () =>
  (mockBatchIO.mock.calls.at(-1)?.[1] as { enabled: boolean }).enabled;

describe("useEventsTraceData across a trace switch", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockBatchIO.mockReturnValue({ data: undefined });
  });

  it("keeps the previous trace whole until observations and scores both carry the next one", () => {
    mockByTraceId.mockReturnValue(events("old-root", false));
    mockScoresForTrace.mockReturnValue(scores(false));
    const { result, rerender } = renderHook(
      ({ traceId }) => useEventsTraceData({ projectId: "p", traceId }),
      { initialProps: { traceId: "old" } },
    );
    expect(result.current.data?.id).toBe("old");
    expect(batchIOEnabled()).toBe(true);

    // Switch: both queries serve the previous trace as placeholder.
    mockByTraceId.mockReturnValue(events("old-root", true));
    mockScoresForTrace.mockReturnValue(scores(true));
    rerender({ traceId: "new" });
    expect(result.current.isPlaceholderData).toBe(true);
    expect(result.current.data?.id).toBe("old");
    expect(result.current.data?.observations[0]?.traceId).toBe("old");
    // No root I/O request pairing the old root with the new trace id.
    expect(batchIOEnabled()).toBe(false);

    // Observations landed, scores still the previous trace's.
    mockByTraceId.mockReturnValue(events("new-root", false));
    rerender({ traceId: "new" });
    expect(result.current.isPlaceholderData).toBe(true);
    expect(result.current.data?.id).toBe("old");
    expect(batchIOEnabled()).toBe(true);

    mockScoresForTrace.mockReturnValue(scores(false));
    rerender({ traceId: "new" });
    expect(result.current.isPlaceholderData).toBe(false);
    expect(result.current.data?.id).toBe("new");
    expect(result.current.data?.observations[0]?.id).toBe("new-root");
  });

  it("silences 401 and 404 on both queries only when silenceNotFound is enabled and exits loading on trace error", () => {
    const refetchEvents = vi.fn();
    const refetchScores = vi.fn();
    mockByTraceId.mockReturnValue({
      data: undefined,
      isLoading: false,
      isError: true,
      isFetching: false,
      error: { data: { code: "NOT_FOUND", httpStatus: 404 } },
      isPlaceholderData: false,
      refetch: refetchEvents,
    });
    mockScoresForTrace.mockReturnValue({
      data: undefined,
      isLoading: true,
      isError: false,
      error: null,
      isPlaceholderData: false,
      refetch: refetchScores,
    });

    const { result, rerender } = renderHook(
      ({ silenceNotFound }: { silenceNotFound?: boolean }) =>
        useEventsTraceData({
          projectId: "p",
          traceId: "missing",
          silenceNotFound,
        }),
      { initialProps: { silenceNotFound: false } },
    );

    expect(mockByTraceId.mock.calls[0]?.[1]?.meta).toBeUndefined();
    expect(mockScoresForTrace.mock.calls[0]?.[1]?.meta).toBeUndefined();

    rerender({ silenceNotFound: true });

    expect(mockByTraceId.mock.calls.at(-1)?.[1]).toMatchObject({
      meta: { silentHttpCodes: [401, 404] },
    });
    expect(mockScoresForTrace.mock.calls.at(-1)?.[1]).toMatchObject({
      meta: { silentHttpCodes: [401, 404] },
    });
    expect(mockBatchIO.mock.calls.at(-1)?.[1]).toMatchObject({
      meta: { silentAllErrors: true },
    });
    expect(result.current.isLoading).toBe(false);
    expect(result.current.error).toEqual({
      data: { code: "NOT_FOUND", httpStatus: 404 },
    });

    // When the trace loads but scores fail, the trace still renders with no trace-level error.
    mockByTraceId.mockReturnValue(events("root-1", false));
    mockScoresForTrace.mockReturnValue({
      data: undefined,
      isLoading: false,
      isError: true,
      error: { data: { code: "NOT_FOUND", httpStatus: 404 } },
      isPlaceholderData: false,
      refetch: refetchScores,
    });
    rerender({ silenceNotFound: true });

    expect(result.current.data?.id).toBe("missing");
    expect(result.current.error).toBeNull();
  });

  it("exposes rootIOStatus and includes rootIOQuery in refetch when root batchIO fails", () => {
    const refetchRootIO = vi.fn();
    mockByTraceId.mockReturnValue(events("root-1", false));
    mockScoresForTrace.mockReturnValue(scores(false));
    mockBatchIO.mockReturnValue({
      data: undefined,
      isError: true,
      isFetching: false,
      error: {
        message: "Internal error",
        data: { code: "INTERNAL_SERVER_ERROR", httpStatus: 500 },
      },
      refetch: refetchRootIO,
    });

    const { result, rerender } = renderHook(() =>
      useEventsTraceData({ projectId: "p", traceId: "trace-1" }),
    );

    expect(result.current.rootIOStatus.isError).toBe(true);
    expect(result.current.rootIOStatus.isTooLarge).toBe(false);

    result.current.rootIOStatus.refetch();
    expect(refetchRootIO).toHaveBeenCalledTimes(1);

    result.current.refetch();
    expect(refetchRootIO).toHaveBeenCalledTimes(2);

    // TanStack Query v5 resets an errored query with no data back to pending
    // (`isError: false`, `isFetching: true`) during retry; hold the error + spinner.
    mockBatchIO.mockReturnValue({
      data: undefined,
      isError: false,
      isFetching: true,
      error: null,
      refetch: refetchRootIO,
    });
    rerender();

    expect(result.current.rootIOStatus.isError).toBe(true);
    expect(result.current.rootIOStatus.isRetrying).toBe(true);

    mockBatchIO.mockReturnValue({
      data: undefined,
      isError: true,
      isFetching: false,
      error: {
        message: "The query result is too large.",
        data: { code: "UNPROCESSABLE_CONTENT", httpStatus: 422 },
      },
      refetch: refetchRootIO,
    });
    rerender();

    expect(result.current.rootIOStatus.isError).toBe(true);
    expect(result.current.rootIOStatus.isRetrying).toBe(false);
    expect(result.current.rootIOStatus.isTooLarge).toBe(true);
  });
});
