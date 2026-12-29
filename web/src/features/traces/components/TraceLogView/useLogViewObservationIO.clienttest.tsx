import {
  act,
  fireEvent,
  render,
  renderHook,
  screen,
} from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { LogViewExpandedContent } from "./LogViewExpandedContent";
import { useLogViewAllObservationsIO } from "./useLogViewAllObservationsIO";
import { useLogViewObservationIO } from "./useLogViewObservationIO";
import { type TreeNode } from "@/src/features/traces/types/treeNode";

const {
  mockUseReadPath,
  mockObservationsByIdQuery,
  mockEventsBatchIOQuery,
  mockObservationsByIdFetch,
  mockGetQueryData,
} = vi.hoisted(() => ({
  mockUseReadPath: vi.fn(),
  mockObservationsByIdQuery: vi.fn(),
  mockEventsBatchIOQuery: vi.fn(),
  mockObservationsByIdFetch: vi.fn(),
  mockGetQueryData: vi.fn(),
}));

vi.mock("@/src/features/events/hooks/useReadPath", () => ({
  useReadPath: () => mockUseReadPath(),
}));

vi.mock("@tanstack/react-query", () => ({
  useQueryClient: () => ({
    getQueryData: mockGetQueryData,
    getQueryState: vi.fn(),
  }),
}));

vi.mock("@/src/utils/api", () => ({
  sendAsPostOption: { trpc: { context: { sendAsPost: true } } },
  shouldRetryResourceQuery: vi.fn(),
  api: {
    useUtils: () => ({
      observations: {
        byId: {
          fetch: (...args: unknown[]) => mockObservationsByIdFetch(...args),
        },
      },
    }),
    observations: {
      byId: {
        useQuery: (input: unknown, options: unknown) =>
          mockObservationsByIdQuery(input, options),
      },
    },
    events: {
      batchIO: {
        useQuery: (input: unknown, options: unknown) =>
          mockEventsBatchIOQuery(input, options),
      },
    },
  },
}));

vi.mock("@/src/components/ui/PrettyJsonView", () => ({
  PrettyJsonView: () => <div data-testid="pretty-json" />,
}));

const startTime = new Date("2026-01-01T00:00:00.000Z");

const node: TreeNode = {
  id: "obs-1",
  observationId: "obs-1",
  traceId: "trace-1",
  type: "SPAN",
  name: "router-agent",
  startTime,
  startTimeSinceTrace: 0,
  startTimeSinceParentStart: null,
  depth: 0,
  children: [],
  childrenDepth: 0,
};

describe("TraceLogView observation I/O error handling", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockUseReadPath.mockReturnValue({ isV4: false });
    mockGetQueryData.mockReturnValue(undefined);
    mockEventsBatchIOQuery.mockReturnValue({
      data: undefined,
      isLoading: false,
      isFetching: false,
      isError: false,
      error: null,
      refetch: vi.fn(),
    });
    mockObservationsByIdQuery.mockReturnValue({
      data: undefined,
      isLoading: false,
      isFetching: false,
      isError: false,
      error: null,
      refetch: vi.fn(),
    });
  });

  it("silences global error toasts on observations.byId and events.batchIO and holds unavailable state during retry", () => {
    const refetchObservation = vi.fn();
    mockObservationsByIdQuery.mockReturnValue({
      data: undefined,
      isLoading: false,
      isFetching: false,
      isError: true,
      error: { data: { code: "NOT_FOUND", httpStatus: 404 } },
      refetch: refetchObservation,
    });

    const { result, rerender } = renderHook(() =>
      useLogViewObservationIO({
        observationId: "obs-1",
        traceId: "trace-1",
        projectId: "proj-1",
        startTime,
        enabled: true,
      }),
    );

    expect(mockObservationsByIdQuery.mock.calls[0]?.[1]).toMatchObject({
      meta: { silentAllErrors: true },
    });
    expect(mockEventsBatchIOQuery.mock.calls[0]?.[1]).toMatchObject({
      meta: { silentAllErrors: true },
    });
    expect(result.current.isError).toBe(true);
    expect(result.current.isUnavailable).toBe(true);

    result.current.refetch();
    expect(refetchObservation).toHaveBeenCalledTimes(1);

    mockObservationsByIdQuery.mockReturnValue({
      data: undefined,
      isLoading: true,
      isFetching: true,
      isError: false,
      error: null,
      refetch: refetchObservation,
    });
    rerender();

    expect(result.current.isError).toBe(true);
    expect(result.current.isUnavailable).toBe(true);
    expect(result.current.isRetrying).toBe(true);
    expect(result.current.isLoading).toBe(false);
  });

  it("renders inline unavailable message with Retry in LogViewExpandedContent on 404", () => {
    const refetchObservation = vi.fn();
    mockObservationsByIdQuery.mockReturnValue({
      data: undefined,
      isLoading: false,
      isFetching: false,
      isError: true,
      error: { data: { code: "NOT_FOUND", httpStatus: 404 } },
      refetch: refetchObservation,
    });

    render(
      <LogViewExpandedContent
        node={node}
        traceId="trace-1"
        projectId="proj-1"
      />,
    );

    expect(
      screen.getByText("This observation isn't available"),
    ).toBeInTheDocument();
    expect(
      screen.getByText("It may still be processing or was deleted."),
    ).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(refetchObservation).toHaveBeenCalledTimes(1);
  });

  it("silences global error toasts when batch-fetching observations.byId in useLogViewAllObservationsIO", async () => {
    mockObservationsByIdFetch.mockRejectedValueOnce(new Error("Not Found"));

    const { result } = renderHook(() =>
      useLogViewAllObservationsIO({
        items: [{ node, isLastSibling: true, treeLines: [] }],
        traceId: "trace-1",
        projectId: "proj-1",
      }),
    );

    await act(async () => {
      await result.current.loadAllData();
    });

    expect(mockObservationsByIdFetch).toHaveBeenCalledWith(
      expect.objectContaining({
        observationId: "obs-1",
        traceId: "trace-1",
        projectId: "proj-1",
      }),
      expect.objectContaining({
        meta: { silentAllErrors: true },
      }),
    );
  });
});
