import { act, renderHook } from "@testing-library/react";
import {
  QueryClient,
  QueryClientProvider,
  useQuery,
  type UseQueryOptions,
} from "@tanstack/react-query";
import { TRPCClientError } from "@trpc/client";
import { type ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { useReadPath } from "@/src/features/events/hooks/useReadPath";
import { useFeatureFacts } from "@/src/features/onboarding/featureState/hooks/useFeatureFacts";
import { useQueryProject } from "@/src/features/projects/hooks";
import type * as ApiModule from "@/src/utils/api";
import { createAppQueryClientConfig } from "@/src/utils/api";
import { TrpcNonJsonResponseError } from "@/src/utils/trpcResponseParseError";

const { trpcErrorToastMock } = vi.hoisted(() => ({
  trpcErrorToastMock: vi.fn(),
}));

vi.mock("@sentry/nextjs", () => ({
  captureException: vi.fn(),
  addBreadcrumb: vi.fn(),
}));

vi.mock("@/src/utils/trpcErrorToast", () => ({
  trpcErrorToast: trpcErrorToastMock,
}));

vi.mock("@/src/features/events/hooks/useReadPath", () => ({
  useReadPath: vi.fn(),
}));

vi.mock("@/src/features/projects/hooks", () => ({
  useQueryProject: vi.fn(),
}));

let usersHasAnyFn = vi.fn<(input: { projectId: string }) => Promise<boolean>>();
let usersHasAnyFromEventsFn =
  vi.fn<(input: { projectId: string }) => Promise<boolean>>();
let sessionsHasAnyFn =
  vi.fn<(input: { projectId: string }) => Promise<boolean>>();
let sessionsHasAnyFromEventsFn =
  vi.fn<(input: { projectId: string }) => Promise<boolean>>();
let hasTracingConfiguredFn =
  vi.fn<(input: { projectId: string }) => Promise<boolean>>();

vi.mock("@/src/utils/api", async (importOriginal) => {
  const actual = await importOriginal<typeof ApiModule>();

  const makeUseQuery =
    (
      key: string,
      getFn: () => (input: { projectId: string }) => Promise<boolean>,
    ) =>
    (
      input: { projectId: string },
      options?: Omit<UseQueryOptions<boolean>, "queryKey" | "queryFn">,
    ) =>
      useQuery({
        ...options,
        queryKey: [key, input.projectId],
        queryFn: () => getFn()(input),
      });

  return {
    ...actual,
    api: {
      users: {
        hasAny: { useQuery: makeUseQuery("users.hasAny", () => usersHasAnyFn) },
        hasAnyFromEvents: {
          useQuery: makeUseQuery(
            "users.hasAnyFromEvents",
            () => usersHasAnyFromEventsFn,
          ),
        },
      },
      sessions: {
        hasAny: {
          useQuery: makeUseQuery("sessions.hasAny", () => sessionsHasAnyFn),
        },
        hasAnyFromEvents: {
          useQuery: makeUseQuery(
            "sessions.hasAnyFromEvents",
            () => sessionsHasAnyFromEventsFn,
          ),
        },
      },
      traces: {
        hasTracingConfigured: {
          useQuery: makeUseQuery(
            "traces.hasTracingConfigured",
            () => hasTracingConfiguredFn,
          ),
        },
      },
    },
  };
});

const trpcError = (path: string, code: string, httpStatus: number) =>
  TRPCClientError.from({
    error: {
      code: -32003,
      message: code,
      data: {
        code,
        httpStatus,
        path,
      },
    },
  });

const createWrapper = (client: QueryClient) => {
  function QueryWrapper({ children }: { children: ReactNode }) {
    return (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    );
  }
  return QueryWrapper;
};

const mockQueryProject = (id: string, hasTraces: boolean) => {
  vi.mocked(useQueryProject).mockReturnValue({
    project: { id, hasTraces },
    organization: null,
  } as unknown as ReturnType<typeof useQueryProject>);
};

describe("useFeatureFacts quiet error handling and polling", () => {
  let queryClient: QueryClient;

  beforeEach(() => {
    vi.useFakeTimers();
    trpcErrorToastMock.mockReset();
    queryClient = new QueryClient(createAppQueryClientConfig());
    vi.mocked(useReadPath).mockReturnValue({
      readPath: "v4",
      isV4: true,
      isV3Legacy: false,
      isResolved: true,
      canToggleV4: true,
    });
    mockQueryProject("project-1", false);
    usersHasAnyFn = vi.fn().mockResolvedValue(false);
    usersHasAnyFromEventsFn = vi.fn().mockResolvedValue(false);
    sessionsHasAnyFn = vi.fn().mockResolvedValue(false);
    sessionsHasAnyFromEventsFn = vi.fn().mockResolvedValue(false);
    hasTracingConfiguredFn = vi.fn().mockResolvedValue(false);
  });

  afterEach(() => {
    queryClient.clear();
    vi.useRealTimers();
  });

  it("silences 403 errors on users.hasAnyFromEvents, stops polling, and keeps onboarding state when project has no traces", async () => {
    usersHasAnyFromEventsFn.mockRejectedValue(
      trpcError("users.hasAnyFromEvents", "FORBIDDEN", 403),
    );

    const { result } = renderHook(() => useFeatureFacts("users", "project-1"), {
      wrapper: createWrapper(queryClient),
    });

    await act(() => vi.advanceTimersByTimeAsync(0));

    expect(usersHasAnyFromEventsFn).toHaveBeenCalledTimes(1);
    expect(trpcErrorToastMock).not.toHaveBeenCalled();
    expect(result.current.facts).toEqual({
      status: "known",
      hasTraces: false,
      isSetUp: false,
      isFromSession: false,
    });

    // Stays quiet and does not poll again over 60 seconds.
    await act(() => vi.advanceTimersByTimeAsync(60_000));
    expect(usersHasAnyFromEventsFn).toHaveBeenCalledTimes(1);
    expect(trpcErrorToastMock).not.toHaveBeenCalled();
  });

  it("shows quiet inline error state without toasting and stops polling on 403 when project already has traces", async () => {
    mockQueryProject("project-2", true);
    sessionsHasAnyFromEventsFn.mockRejectedValue(
      TRPCClientError.from(new TrpcNonJsonResponseError(403)),
    );

    const { result } = renderHook(
      () => useFeatureFacts("sessions", "project-2"),
      { wrapper: createWrapper(queryClient) },
    );

    await act(() => vi.advanceTimersByTimeAsync(0));

    expect(sessionsHasAnyFromEventsFn).toHaveBeenCalledTimes(1);
    expect(trpcErrorToastMock).not.toHaveBeenCalled();
    expect(result.current.facts).toEqual({ status: "error" });

    // No background polling after 403.
    await act(() => vi.advanceTimersByTimeAsync(60_000));
    expect(sessionsHasAnyFromEventsFn).toHaveBeenCalledTimes(1);

    // Explicit retry still works and recovers to ready when allowed.
    sessionsHasAnyFromEventsFn.mockResolvedValue(true);
    await act(async () => {
      result.current.retry();
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(sessionsHasAnyFromEventsFn).toHaveBeenCalledTimes(2);
    expect(result.current.facts).toEqual({
      status: "known",
      hasTraces: true,
      isSetUp: true,
      isFromSession: false,
    });
  });

  it("silences legacy v3 checks and stops polling on 403", async () => {
    vi.mocked(useReadPath).mockReturnValue({
      readPath: "v3",
      isV4: false,
      isV3Legacy: true,
      isResolved: true,
      canToggleV4: true,
    });
    usersHasAnyFn.mockRejectedValue(
      trpcError("users.hasAny", "FORBIDDEN", 403),
    );

    renderHook(() => useFeatureFacts("users", "project-1"), {
      wrapper: createWrapper(queryClient),
    });

    await act(() => vi.advanceTimersByTimeAsync(30_000));

    expect(usersHasAnyFn).toHaveBeenCalledTimes(1);
    expect(trpcErrorToastMock).not.toHaveBeenCalled();
  });

  it("backs off gradually after non-403 failures without showing a toast", async () => {
    mockQueryProject("project-3", true);
    // Use 422 (no per-fetch retries in shouldRetryQuery) to observe exact poll intervals cleanly.
    usersHasAnyFromEventsFn.mockRejectedValue(
      trpcError("users.hasAnyFromEvents", "UNPROCESSABLE_CONTENT", 422),
    );

    const { result } = renderHook(() => useFeatureFacts("users", "project-3"), {
      wrapper: createWrapper(queryClient),
    });

    await act(() => vi.advanceTimersByTimeAsync(0));
    expect(usersHasAnyFromEventsFn).toHaveBeenCalledTimes(1);
    expect(result.current.facts).toEqual({ status: "error" });
    expect(trpcErrorToastMock).not.toHaveBeenCalled();

    // First backoff is 20s (not 10s).
    await act(() => vi.advanceTimersByTimeAsync(19_999));
    expect(usersHasAnyFromEventsFn).toHaveBeenCalledTimes(1);

    await act(() => vi.advanceTimersByTimeAsync(1));
    expect(usersHasAnyFromEventsFn).toHaveBeenCalledTimes(2);

    // Second backoff is 40s.
    await act(() => vi.advanceTimersByTimeAsync(39_999));
    expect(usersHasAnyFromEventsFn).toHaveBeenCalledTimes(2);

    await act(() => vi.advanceTimersByTimeAsync(1));
    expect(usersHasAnyFromEventsFn).toHaveBeenCalledTimes(3);

    // Recovery resets consecutive failure backoff: after a success, a new failure backs off to 20s again.
    usersHasAnyFromEventsFn.mockResolvedValueOnce(false);
    await act(() => vi.advanceTimersByTimeAsync(80_000));
    expect(usersHasAnyFromEventsFn).toHaveBeenCalledTimes(4);

    // Healthy polling resumes at 10s, then fails again.
    await act(() => vi.advanceTimersByTimeAsync(10_000));
    expect(usersHasAnyFromEventsFn).toHaveBeenCalledTimes(5);

    // Backoff restarts at 20s (not 160s / 300s).
    await act(() => vi.advanceTimersByTimeAsync(19_999));
    expect(usersHasAnyFromEventsFn).toHaveBeenCalledTimes(5);

    await act(() => vi.advanceTimersByTimeAsync(1));
    expect(usersHasAnyFromEventsFn).toHaveBeenCalledTimes(6);
    expect(trpcErrorToastMock).not.toHaveBeenCalled();
  });

  it("silences tracing check failures in useHasTracingData without showing a toast", async () => {
    hasTracingConfiguredFn.mockRejectedValue(
      trpcError("traces.hasTracingConfigured", "FORBIDDEN", 403),
    );

    const { result } = renderHook(() => useFeatureFacts("users", "project-1"), {
      wrapper: createWrapper(queryClient),
    });

    await act(() => vi.advanceTimersByTimeAsync(0));

    expect(hasTracingConfiguredFn).toHaveBeenCalledTimes(1);
    expect(result.current.facts).toEqual({ status: "error" });
    expect(trpcErrorToastMock).not.toHaveBeenCalled();
  });
});
