import { renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  useEventsSessionDetailData,
  useLegacySessionDetailData,
} from "@/src/features/sessions/hooks/useSessionDetailData";
import { useSessionScopeActionsData } from "@/src/features/traces/hooks/useSessionScopeActionsData";
import { useSessionScopeHeaderData } from "@/src/features/traces/hooks/useSessionScopeHeaderData";
import { useTraceHeaderWorkflowData } from "@/src/features/traces/hooks/useTraceHeaderWorkflowData";

const {
  mockByIdWithScores,
  mockByIdWithScoresFromEvents,
  mockTracesFromEvents,
  mockCommentsCount,
} = vi.hoisted(() => ({
  mockByIdWithScores: vi.fn(),
  mockByIdWithScoresFromEvents: vi.fn(),
  mockTracesFromEvents: vi.fn(),
  mockCommentsCount: vi.fn(),
}));

vi.mock("@/src/features/sessions/hooks/useSessionViewSelection", () => ({
  useSessionViewSelection: () => ({
    configuration: {
      filters: [],
      unmatchedTraces: "show",
      viewMode: "conversational",
    },
  }),
}));

vi.mock("@/src/utils/api", () => ({
  shouldRetryResourceQuery: vi.fn(),
  api: {
    sessions: {
      byIdWithScores: {
        useQuery: (input: unknown, options: unknown) =>
          mockByIdWithScores(input, options),
      },
      byIdWithScoresFromEvents: {
        useQuery: (input: unknown, options: unknown) =>
          mockByIdWithScoresFromEvents(input, options),
      },
      tracesFromEvents: {
        useQuery: (input: unknown, options: unknown) =>
          mockTracesFromEvents(input, options),
      },
    },
    comments: {
      getCountByObjectId: {
        useQuery: (input: unknown, options: unknown) =>
          mockCommentsCount(input, options),
      },
    },
  },
}));

describe("session detail data hooks", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    const idleQuery = {
      data: undefined,
      isLoading: false,
      isFetching: false,
      isError: false,
      isSuccess: false,
      error: null,
      refetch: vi.fn(),
    };
    mockByIdWithScores.mockReturnValue(idleQuery);
    mockByIdWithScoresFromEvents.mockReturnValue(idleQuery);
    mockTracesFromEvents.mockReturnValue(idleQuery);
    mockCommentsCount.mockReturnValue(idleQuery);
  });

  it("silences 401 and 404 on detail queries and only 404 on the other session callers", () => {
    renderHook(() =>
      useLegacySessionDetailData({ projectId: "p", sessionId: "missing" }),
    );
    renderHook(() =>
      useEventsSessionDetailData({ projectId: "p", sessionId: "missing" }),
    );
    renderHook(() =>
      useSessionScopeActionsData({
        projectId: "p",
        sessionId: "missing",
        enabled: true,
      }),
    );
    renderHook(() =>
      useTraceHeaderWorkflowData({
        projectId: "p",
        sessionId: "missing",
        objectId: "missing",
        objectType: "SESSION",
        isMember: true,
      }),
    );
    renderHook(() =>
      useSessionScopeHeaderData({
        projectId: "p",
        sessionId: "missing",
      }),
    );

    expect(mockByIdWithScores).toHaveBeenCalledTimes(1);
    expect(mockByIdWithScores.mock.calls[0]?.[1]).toMatchObject({
      meta: { silentHttpCodes: [401, 404] },
    });

    expect(mockByIdWithScoresFromEvents).toHaveBeenCalledTimes(4);
    expect(mockByIdWithScoresFromEvents.mock.calls[0]?.[1]).toMatchObject({
      meta: { silentHttpCodes: [401, 404] },
    });
    for (const call of mockByIdWithScoresFromEvents.mock.calls.slice(1)) {
      expect(call[1]).toMatchObject({
        meta: { silentHttpCodes: [404] },
      });
    }
  });

  it.each([
    {
      name: "legacy",
      useHook: useLegacySessionDetailData,
      mockQuery: mockByIdWithScores,
    },
    {
      name: "events",
      useHook: useEventsSessionDetailData,
      mockQuery: mockByIdWithScoresFromEvents,
    },
  ])(
    "holds isNotFound during an in-place retry and clears it on session switch ($name)",
    ({ useHook, mockQuery }) => {
      mockQuery.mockReturnValue({
        data: undefined,
        isLoading: false,
        isFetching: false,
        isError: true,
        isSuccess: false,
        error: { data: { code: "NOT_FOUND" } },
        refetch: vi.fn(),
      });

      const { result, rerender } = renderHook(
        ({ sessionId }) => useHook({ projectId: "p", sessionId }),
        { initialProps: { sessionId: "missing" } },
      );

      expect(result.current.isNotFound).toBe(true);
      expect(result.current.isUnauthorized).toBe(false);

      // Refetching an errored query in TanStack Query v5 resets error to null while fetching.
      mockQuery.mockReturnValue({
        data: undefined,
        isLoading: true,
        isFetching: true,
        isError: false,
        isSuccess: false,
        error: null,
        refetch: vi.fn(),
      });
      rerender({ sessionId: "missing" });
      expect(result.current.isNotFound).toBe(true);
      expect(result.current.isFetching).toBe(true);

      // Navigating to another session must not inherit the previous session's not-found state.
      rerender({ sessionId: "other" });
      expect(result.current.isNotFound).toBe(false);
    },
  );
});
