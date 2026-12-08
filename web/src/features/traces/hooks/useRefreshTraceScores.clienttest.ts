import { renderHook } from "@testing-library/react";
import { CancelledError } from "@tanstack/react-query";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { useRefreshTraceScores } from "@/src/features/traces/hooks/useRefreshTraceScores";

const mocks = vi.hoisted(() => ({
  invalidateScores: vi.fn(),
  fetchScores: vi.fn(),
  cancelScores: vi.fn(),
  setQueriesData: vi.fn(),
  getSessionObservations: vi.fn(),
  setSessionObservations: vi.fn(),
  invalidateTrace: vi.fn(),
}));

vi.mock("@/src/features/events/hooks/useReadPath", () => ({
  useReadPath: () => ({ isV4: true }),
}));

vi.mock("@/src/utils/api", () => ({
  api: {
    useUtils: () => ({
      events: {
        scoresForTrace: {
          invalidate: mocks.invalidateScores,
          fetch: mocks.fetchScores,
          cancel: mocks.cancelScores,
          setQueriesData: mocks.setQueriesData,
        },
      },
      sessions: {
        observationsForSessionFromEvents: {
          getData: mocks.getSessionObservations,
          setData: mocks.setSessionObservations,
        },
      },
      traces: {
        byIdWithObservationsAndScores: {
          invalidate: mocks.invalidateTrace,
        },
      },
    }),
  },
}));

const refresh = () =>
  renderHook(() =>
    useRefreshTraceScores({
      projectId: "project",
      traceId: "trace",
      sessionId: "session",
    }),
  ).result.current;

describe("useRefreshTraceScores", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.getSessionObservations.mockReturnValue({
      scores: [],
      corrections: [],
    });
    mocks.invalidateScores.mockResolvedValue(undefined);
    mocks.fetchScores.mockResolvedValue([]);
    mocks.cancelScores.mockResolvedValue(undefined);
  });

  it("does not reject when a superseded scoresForTrace fetch is cancelled", async () => {
    mocks.fetchScores.mockRejectedValue(new CancelledError());

    await expect(refresh()()).resolves.toBeUndefined();
    expect(mocks.cancelScores).not.toHaveBeenCalled();
    expect(mocks.setQueriesData).not.toHaveBeenCalled();
    expect(mocks.setSessionObservations).not.toHaveBeenCalled();
  });

  it("writes fetched scores into matching observers instead of joining an in-flight query", async () => {
    const refreshed: never[] = [];
    mocks.fetchScores.mockResolvedValue(refreshed);

    await expect(refresh()()).resolves.toBeUndefined();
    expect(mocks.invalidateScores).not.toHaveBeenCalled();
    expect(mocks.cancelScores).toHaveBeenCalledWith(
      { projectId: "project", traceId: "trace" },
      { silent: true },
    );
    expect(mocks.setQueriesData).toHaveBeenCalledWith(
      { projectId: "project", traceId: "trace" },
      {},
      expect.any(Function),
    );
    expect(mocks.setQueriesData.mock.calls[0]?.[2]?.()).toBe(refreshed);
    expect(mocks.setSessionObservations).toHaveBeenCalled();
  });
});
