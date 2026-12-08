import { renderHook } from "@testing-library/react";
import { CancelledError } from "@tanstack/react-query";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { useRefreshTraceScores } from "@/src/features/traces/hooks/useRefreshTraceScores";

const mocks = vi.hoisted(() => ({
  invalidateScores: vi.fn(),
  fetchScores: vi.fn(),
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
  });

  it("does not reject when a superseded scoresForTrace fetch is cancelled", async () => {
    mocks.fetchScores.mockRejectedValue(new CancelledError());

    await expect(refresh()()).resolves.toBeUndefined();
    expect(mocks.invalidateScores).toHaveBeenCalledWith(
      { projectId: "project", traceId: "trace" },
      undefined,
      { cancelRefetch: false },
    );
    expect(mocks.setSessionObservations).not.toHaveBeenCalled();
  });
});
