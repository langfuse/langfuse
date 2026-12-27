import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook } from "@testing-library/react";
import { type ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { useParsedObservation } from "@/src/features/traces/hooks/useParsedObservation";

const mocks = vi.hoisted(() => ({
  isV4: false,
  byId: vi.fn(),
  batchIO: vi.fn(),
}));

vi.mock("@/src/features/events/hooks/useReadPath", () => ({
  useReadPath: () => ({ isV4: mocks.isV4 }),
}));

vi.mock("@/src/utils/api", () => ({
  sendAsPostOption: {},
  api: {
    observations: {
      byId: {
        useQuery: (input: unknown, options: unknown) =>
          mocks.byId(input, options),
      },
    },
    events: {
      batchIO: {
        useQuery: (input: unknown, options: unknown) =>
          mocks.batchIO(input, options),
      },
    },
  },
}));

vi.mock("@/src/workers/jsonParserWorkerClient", () => ({
  parseIoOffThread: vi.fn(),
}));

function wrapper({ children }: { children: ReactNode }) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return (
    <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
  );
}

describe("useParsedObservation", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.isV4 = false;
    mocks.byId.mockReturnValue({
      data: undefined,
      isLoading: false,
      isError: false,
      isFetching: false,
      error: null,
      refetch: vi.fn(),
    });
    mocks.batchIO.mockReturnValue({
      data: undefined,
      isLoading: false,
      isError: false,
      isFetching: false,
      error: null,
      refetch: vi.fn(),
    });
  });

  it("silences global error toasts on both v3 and v4 observation detail queries", () => {
    renderHook(
      () =>
        useParsedObservation({
          observationId: "obs-1",
          traceId: "trace-1",
          projectId: "proj-1",
        }),
      { wrapper },
    );

    expect(mocks.byId.mock.calls[0]?.[1]).toMatchObject({
      meta: { silentAllErrors: true },
    });
    expect(mocks.batchIO.mock.calls[0]?.[1]).toMatchObject({
      meta: { silentAllErrors: true },
    });
  });

  it("classifies 422 separately from retryable errors and retries the active query", () => {
    const refetchV4 = vi.fn();
    mocks.isV4 = true;
    mocks.batchIO.mockReturnValue({
      data: undefined,
      isLoading: false,
      isError: true,
      isFetching: false,
      error: { data: { code: "NOT_FOUND", httpStatus: 404 } },
      refetch: refetchV4,
    });

    const { result, rerender } = renderHook(
      () =>
        useParsedObservation({
          observationId: "obs-1",
          traceId: "trace-1",
          projectId: "proj-1",
        }),
      { wrapper },
    );

    expect(result.current.isError).toBe(true);
    expect(result.current.isTooLarge).toBe(false);

    act(() => {
      result.current.refetch();
    });
    expect(refetchV4).toHaveBeenCalledTimes(1);

    // TanStack Query v5 resets an errored query with no data back to pending
    // while refetching; hold the inline error and show the retry spinner.
    mocks.batchIO.mockReturnValue({
      data: undefined,
      isLoading: true,
      isError: false,
      isFetching: true,
      error: null,
      refetch: refetchV4,
    });
    rerender();

    expect(result.current.isError).toBe(true);
    expect(result.current.isRetrying).toBe(true);
    expect(result.current.isLoadingObservation).toBe(false);

    mocks.batchIO.mockReturnValue({
      data: undefined,
      isLoading: false,
      isError: true,
      isFetching: false,
      error: { data: { code: "UNPROCESSABLE_CONTENT", httpStatus: 422 } },
      refetch: refetchV4,
    });
    rerender();

    expect(result.current.isError).toBe(true);
    expect(result.current.isRetrying).toBe(false);
    expect(result.current.isTooLarge).toBe(true);
  });
});
