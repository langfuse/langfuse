import {
  act,
  fireEvent,
  render,
  renderHook,
  screen,
} from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { LogViewExpandedContent } from "./LogViewExpandedContent";
import { ClipboardProvider } from "@/src/context/ClipboardContext/ClipboardProvider";
import { LayerProvider } from "@/src/context/LayerContext/LayerContext";
import { TraceLogView } from "./TraceLogView";
import { LogViewJsonMode } from "./LogViewJsonMode";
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

vi.mock("@/src/components/ui/CodeJsonViewer", () => ({
  JSONView: ({ json }: { json: unknown }) => (
    <div data-testid="code-json-view">{JSON.stringify(json)}</div>
  ),
}));

vi.mock("@/src/features/traces/contexts/ViewPreferencesProvider", () => ({
  useViewPreferences: () => ({ logViewMode: "chronological" }),
}));

vi.mock("@/src/features/traces/contexts/JsonExpansionProvider", () => ({
  useJsonExpansion: () => ({ formattedExpansion: {} }),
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

vi.mock("@/src/features/traces/contexts/TraceDataProvider", () => ({
  useTraceData: () => {
    const observation = { ...node, startTime: new Date(node.startTime) };
    return {
      scope: { type: "trace" },
      roots: [observation],
      observations: [observation],
    };
  },
}));

describe("TraceLogView observation I/O", () => {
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

  it("renders too-large message without Retry on size-related 422, holds it during refetch, and keeps Retry for non-size 422", () => {
    const size422Error = {
      message: "The query result is too large",
      data: { code: "UNPROCESSABLE_CONTENT", httpStatus: 422 },
    };
    mockObservationsByIdQuery.mockReturnValue({
      data: undefined,
      isLoading: false,
      isFetching: false,
      isError: true,
      error: size422Error,
      refetch: vi.fn(),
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

    expect(result.current.isTooLarge).toBe(true);

    // Refetching an errored no-data query clears `error` while `isFetching` is true.
    mockObservationsByIdQuery.mockReturnValue({
      data: undefined,
      isLoading: true,
      isFetching: true,
      isError: false,
      error: null,
      refetch: vi.fn(),
    });
    rerender();

    expect(result.current.isTooLarge).toBe(true);
    expect(result.current.isError).toBe(true);
    expect(result.current.isLoading).toBe(false);

    mockObservationsByIdQuery.mockReturnValue({
      data: undefined,
      isLoading: false,
      isFetching: false,
      isError: true,
      error: size422Error,
      refetch: vi.fn(),
    });

    const { unmount } = render(
      <LogViewExpandedContent
        node={node}
        traceId="trace-1"
        projectId="proj-1"
      />,
    );

    expect(
      screen.getByText("This observation is too large to show here"),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Retry" }),
    ).not.toBeInTheDocument();
    unmount();

    // Non-size 422s (e.g. ClickHouse timeout) must fall through to Retry.
    mockObservationsByIdQuery.mockReturnValue({
      data: undefined,
      isLoading: false,
      isFetching: false,
      isError: true,
      error: {
        message: "Query timed out. Please try again.",
        data: { code: "UNPROCESSABLE_CONTENT", httpStatus: 422 },
      },
      refetch: vi.fn(),
    });

    render(
      <LogViewExpandedContent
        node={node}
        traceId="trace-1"
        projectId="proj-1"
      />,
    );

    expect(
      screen.getByText("Couldn't load this observation"),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Retry" })).toBeInTheDocument();
  });

  it("keeps loaded payload (including empty I/O) visible in LogViewExpandedContent when a background refetch fails", () => {
    const refetchObservation = vi.fn();
    mockObservationsByIdQuery.mockReturnValue({
      data: { input: { prompt: "hello" }, output: { reply: "world" } },
      isLoading: false,
      isFetching: false,
      isError: true,
      error: { data: { code: "INTERNAL_SERVER_ERROR", httpStatus: 500 } },
      refetch: refetchObservation,
    });

    const { unmount } = render(
      <LogViewExpandedContent
        node={node}
        traceId="trace-1"
        projectId="proj-1"
      />,
    );

    expect(screen.getByTestId("pretty-json")).toBeInTheDocument();
    expect(
      screen.getByText("Couldn't refresh this observation"),
    ).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(refetchObservation).toHaveBeenCalledTimes(1);

    unmount();

    // Loaded observation with empty input/output/metadata still treats a refetch
    // failure as a refresh error rather than an initial load failure.
    mockObservationsByIdQuery.mockReturnValue({
      data: { input: null, output: null, metadata: null },
      isLoading: false,
      isFetching: false,
      isError: true,
      error: { data: { code: "INTERNAL_SERVER_ERROR", httpStatus: 500 } },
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
      screen.getByText("Couldn't refresh this observation"),
    ).toBeInTheDocument();
    expect(screen.getByText("No input/output/metadata")).toBeInTheDocument();
  });

  it("silences 401/404 toasts when batch-fetching observations.byId and surfaces failed items inline in LogViewJsonMode", async () => {
    mockObservationsByIdFetch.mockRejectedValueOnce(new Error("Not Found"));

    render(
      <LogViewJsonMode
        items={[{ node, isLastSibling: true, treeLines: [] }]}
        traceId="trace-1"
        projectId="proj-1"
        isCollapsed={false}
        onToggleCollapse={vi.fn()}
      />,
    );

    expect(
      await screen.findByText("Couldn't load input/output for 1 observation."),
    ).toBeInTheDocument();
    expect(screen.getByTestId("code-json-view")).toBeInTheDocument();

    expect(mockObservationsByIdFetch).toHaveBeenCalledWith(
      expect.objectContaining({
        observationId: "obs-1",
        traceId: "trace-1",
        projectId: "proj-1",
      }),
      expect.objectContaining({
        meta: { silentHttpCodes: [401, 404] },
      }),
    );

    mockObservationsByIdFetch.mockResolvedValueOnce({
      input: { prompt: "ok" },
      output: null,
      metadata: null,
    });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    });
    expect(mockObservationsByIdFetch).toHaveBeenCalledTimes(2);
  });

  it("keeps a log search in Formatted when switching to Raw and back", async () => {
    vi.stubGlobal(
      "IntersectionObserver",
      class {
        observe() {}
        disconnect() {}
      },
    );
    try {
      mockGetQueryData.mockReturnValueOnce({ input: "hello" });
      const props = { traceId: "trace-1", projectId: "proj-1" };
      const { rerender } = render(
        <TraceLogView {...props} currentView="pretty" />,
        {
          wrapper: ({ children }) => (
            <LayerProvider>
              <ClipboardProvider>{children}</ClipboardProvider>
            </LayerProvider>
          ),
        },
      );

      fireEvent.change(screen.getByPlaceholderText("Search observations..."), {
        target: { value: "missing" },
      });
      const noResults = 'No observations match "missing"';
      expect(screen.getByText(noResults)).toBeInTheDocument();

      rerender(<TraceLogView {...props} currentView="json" />);
      const json = await screen.findByText(/router-agent/);
      expect(json).toHaveTextContent("hello");

      // Rebuilding the same observations must not unmount the scrolled JSON.
      rerender(<TraceLogView {...props} currentView="json" />);
      expect(json).toBeInTheDocument();

      rerender(<TraceLogView {...props} currentView="pretty" />);
      expect(screen.getByDisplayValue("missing")).toBeInTheDocument();
      expect(screen.getByText(noResults)).toBeInTheDocument();
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
