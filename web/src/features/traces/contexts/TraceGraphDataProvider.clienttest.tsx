import { act, renderHook } from "@testing-library/react";
import { type ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  TraceGraphDataProvider,
  useTraceGraphData,
} from "@/src/features/traces/contexts/TraceGraphDataProvider";

const mocks = vi.hoisted(() => ({
  isV4: true,
  tracesGraph: vi.fn(),
  eventsGraph: vi.fn(),
  sessionGraph: vi.fn(),
}));

vi.mock("@/src/features/events/hooks/useReadPath", () => ({
  useReadPath: () => ({ isV4: mocks.isV4 }),
}));

vi.mock("@/src/utils/api", () => ({
  api: {
    traces: {
      getAgentGraphData: {
        useQuery: (input: unknown, options: unknown) =>
          mocks.tracesGraph(input, options),
      },
    },
    events: {
      getAgentGraphData: {
        useQuery: (input: unknown, options: unknown) =>
          mocks.eventsGraph(input, options),
      },
    },
    sessions: {
      agentGraphDataForSessionFromEvents: {
        useQuery: (input: unknown, options: unknown) =>
          mocks.sessionGraph(input, options),
      },
    },
  },
}));

const idleQuery = () => ({
  data: undefined,
  isLoading: false,
  isError: false,
  isFetching: false,
  error: null,
  refetch: vi.fn(),
});

const observations = [{ startTime: new Date("2026-08-12T00:00:00.000Z") }];

function wrapper({ children }: { children: ReactNode }) {
  return (
    <TraceGraphDataProvider
      projectId="proj-1"
      target={{ type: "trace", traceId: "trace-1" }}
      observations={observations}
    >
      {children}
    </TraceGraphDataProvider>
  );
}

describe("TraceGraphDataProvider", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.isV4 = true;
    mocks.tracesGraph.mockReturnValue(idleQuery());
    mocks.eventsGraph.mockReturnValue(idleQuery());
    mocks.sessionGraph.mockReturnValue(idleQuery());
  });

  it("silences global error toasts on all agent graph queries", () => {
    renderHook(() => useTraceGraphData(), { wrapper });

    expect(mocks.tracesGraph.mock.calls[0]?.[1]).toMatchObject({
      meta: { silentAllErrors: true },
    });
    expect(mocks.eventsGraph.mock.calls[0]?.[1]).toMatchObject({
      meta: { silentAllErrors: true },
    });
    expect(mocks.sessionGraph.mock.calls[0]?.[1]).toMatchObject({
      meta: { silentAllErrors: true },
    });
  });

  it("exposes inline error state with retry and distinguishes 422 too-large errors", () => {
    const refetchEvents = vi.fn();
    mocks.eventsGraph.mockReturnValue({
      data: undefined,
      isLoading: false,
      isError: true,
      isFetching: false,
      error: { data: { code: "NOT_FOUND", httpStatus: 404 } },
      refetch: refetchEvents,
    });

    const { result, rerender } = renderHook(() => useTraceGraphData(), {
      wrapper,
    });

    expect(result.current.isError).toBe(true);
    expect(result.current.isTooLargeError).toBe(false);

    act(() => {
      result.current.refetch();
    });
    expect(refetchEvents).toHaveBeenCalledTimes(1);

    // TanStack Query v5 resets an errored query with no data back to pending
    // while refetching; hold the error state and spin Retry instead of loading.
    mocks.eventsGraph.mockReturnValue({
      data: undefined,
      isLoading: true,
      isError: false,
      isFetching: true,
      error: null,
      refetch: refetchEvents,
    });
    rerender();

    expect(result.current.isError).toBe(true);
    expect(result.current.isRetrying).toBe(true);
    expect(result.current.isLoading).toBe(false);

    // Transient 422 resource errors (e.g. ClickHouse timeout/overcommit) remain retryable
    // and do not falsely disable the Graph tab as "too many observations".
    mocks.eventsGraph.mockReturnValue({
      data: undefined,
      isLoading: false,
      isError: true,
      isFetching: false,
      error: {
        message: "Your query could not be completed.",
        data: { code: "UNPROCESSABLE_CONTENT", httpStatus: 422 },
      },
      refetch: refetchEvents,
    });
    rerender();

    expect(result.current.isError).toBe(true);
    expect(result.current.isTooLargeError).toBe(false);
    expect(result.current.graphAvailability).not.toEqual({
      available: false,
      reason: "too-large",
    });

    // Result-size 422 sets isTooLargeError for the inline graph view state.
    mocks.eventsGraph.mockReturnValue({
      data: undefined,
      isLoading: false,
      isError: true,
      isFetching: false,
      error: {
        message:
          "The query result is too large. Try a shorter date range or add more specific filters.",
        data: { code: "UNPROCESSABLE_CONTENT", httpStatus: 422 },
      },
      refetch: refetchEvents,
    });
    rerender();

    expect(result.current.isError).toBe(true);
    expect(result.current.isTooLargeError).toBe(true);
  });
});
