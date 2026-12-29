import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { X } from "@langfuse/icons";

import { usePeekData } from "@/src/components/table/peek/hooks/usePeekData";
import { TraceDetailBody } from "@/src/features/traces/components/TraceDetailBody";

const {
  mockUseReadPath,
  mockUseSession,
  mockByTraceId,
  mockScoresForTrace,
  mockBatchIO,
  mockTracesQuery,
  mockTraceReadConfigQuery,
  mockTrace,
  mockHeader,
} = vi.hoisted(() => ({
  mockUseReadPath: vi.fn(),
  mockUseSession: vi.fn(),
  mockByTraceId: vi.fn(),
  mockScoresForTrace: vi.fn(),
  mockBatchIO: vi.fn(),
  mockTracesQuery: vi.fn(),
  mockTraceReadConfigQuery: vi.fn(),
  mockTrace: vi.fn((_props: unknown) => <div data-testid="trace-loading" />),
  mockHeader: vi.fn((_props: unknown) => <div data-testid="entity-header" />),
}));

vi.mock("@/src/features/events/hooks/useReadPath", () => ({
  useReadPath: () => mockUseReadPath(),
}));

vi.mock("next-auth/react", () => ({
  useSession: () => mockUseSession(),
}));

vi.mock("@/src/utils/api", () => ({
  sendAsPostOption: {},
  shouldRetryResourceQuery: vi.fn(),
  api: {
    public: {
      traceReadConfig: {
        useQuery: (input: unknown, options: unknown) =>
          mockTraceReadConfigQuery(input, options),
      },
    },
    traces: {
      byIdWithObservationsAndScores: {
        useQuery: (input: unknown, options: unknown) =>
          mockTracesQuery(input, options),
      },
    },
    events: {
      byTraceId: {
        useQuery: (input: unknown, options: unknown) =>
          mockByTraceId(input, options),
      },
      scoresForTrace: {
        useQuery: (input: unknown, options: unknown) =>
          mockScoresForTrace(input, options),
      },
      batchIO: {
        useQuery: (input: unknown, options: unknown) =>
          mockBatchIO(input, options),
      },
    },
  },
}));

vi.mock("@/src/features/traces/components/Trace", () => ({
  Trace: (props: unknown) => mockTrace(props),
}));

vi.mock(
  "@/src/components/ObservabilityEntityDetailHeader/ObservabilityEntityDetailHeader",
  () => ({
    ObservabilityEntityDetailHeader: (props: unknown) => mockHeader(props),
  }),
);

function PeekTraceHarness({ traceId }: { traceId: string }) {
  const trace = usePeekData({
    projectId: "proj-1",
    traceId,
  });

  return (
    <TraceDetailBody
      trace={trace.data}
      context="peek"
      isPlaceholderData={trace.isPlaceholderData}
      rootIOStatus={trace.rootIOStatus}
      errorState={trace.errorState}
      header={{
        variant: "peek",
        headerProps: {
          itemType: "TRACE",
          title: traceId,
          actions: [
            {
              id: "close",
              type: "button",
              label: "Close",
              icon: X,
              pinned: true,
              onClick: vi.fn(),
            },
          ],
        },
      }}
    />
  );
}

describe("peek trace error and unavailable handling", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockUseReadPath.mockReturnValue({ isV4: true });
    mockUseSession.mockReturnValue({ status: "authenticated" });
    mockTraceReadConfigQuery.mockReturnValue({
      data: undefined,
      isLoading: false,
    });
    mockTracesQuery.mockReturnValue({
      data: undefined,
      isLoading: false,
      isFetching: false,
      isError: false,
      error: null,
      isPlaceholderData: false,
      refetch: vi.fn(),
    });
    mockBatchIO.mockReturnValue({
      data: undefined,
      isError: false,
      isFetching: false,
      error: null,
      refetch: vi.fn(),
    });
  });

  it("silences 401/404 toasts on both events queries and renders inline unavailable state with Retry", () => {
    const refetchEvents = vi.fn();
    const refetchScores = vi.fn();
    mockByTraceId.mockReturnValue({
      data: undefined,
      isLoading: false,
      isFetching: false,
      isError: true,
      error: { data: { code: "NOT_FOUND", httpStatus: 404 } },
      isPlaceholderData: false,
      refetch: refetchEvents,
    });
    mockScoresForTrace.mockReturnValue({
      data: undefined,
      isLoading: false,
      isFetching: false,
      isError: true,
      error: { data: { code: "NOT_FOUND", httpStatus: 404 } },
      isPlaceholderData: false,
      refetch: refetchScores,
    });

    render(<PeekTraceHarness traceId="trace-missing" />);

    expect(mockByTraceId.mock.calls[0]?.[1]).toMatchObject({
      meta: { silentHttpCodes: [401, 404] },
    });
    expect(mockScoresForTrace.mock.calls[0]?.[1]).toMatchObject({
      meta: { silentHttpCodes: [401, 404] },
    });
    expect(screen.getByTestId("entity-header")).toBeInTheDocument();
    expect(screen.queryByTestId("trace-loading")).not.toBeInTheDocument();
    expect(screen.getByText("This trace isn't available")).toBeInTheDocument();
    expect(
      screen.getByText("It may still be processing or was deleted."),
    ).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(refetchEvents).toHaveBeenCalledTimes(1);
    expect(refetchScores).toHaveBeenCalledTimes(1);
  });

  it("renders inline error state with Retry when the trace query fails with a 500", () => {
    const refetchEvents = vi.fn();
    const refetchScores = vi.fn();
    mockByTraceId.mockReturnValue({
      data: undefined,
      isLoading: false,
      isFetching: false,
      isError: true,
      error: { data: { code: "INTERNAL_SERVER_ERROR", httpStatus: 500 } },
      isPlaceholderData: false,
      refetch: refetchEvents,
    });
    mockScoresForTrace.mockReturnValue({
      data: [],
      isLoading: false,
      isFetching: false,
      isError: false,
      error: null,
      isPlaceholderData: false,
      refetch: refetchScores,
    });

    render(<PeekTraceHarness traceId="trace-500" />);

    expect(screen.queryByTestId("trace-loading")).not.toBeInTheDocument();
    expect(screen.getByText("Couldn't load this trace")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(refetchEvents).toHaveBeenCalledTimes(1);
  });
});
