import { TRACE_TRANSCRIPT_EVAL_COLUMN } from "@langfuse/shared";
import { renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { useTraceSampleTranscript } from "./useEvaluatorTraceSample";

const mocks = vi.hoisted(() => ({
  useQuery: vi.fn(),
}));

vi.mock("@/src/utils/api", () => ({
  api: {
    events: {
      transcriptByTraceId: {
        useQuery: mocks.useQuery,
      },
    },
  },
}));

const sample = {
  id: "obs-1",
  traceId: "trace-1",
  startTime: new Date("2026-01-01T00:00:00.000Z"),
} as Parameters<typeof useTraceSampleTranscript>[0]["sample"];

const nonEmptyTranscript = {
  threads: [
    {
      conversationHistory: [],
      currentTurn: {
        nestingLevel: 0,
        observations: [{ id: "obs-1", traceId: "trace-1" }],
        messages: [
          {
            observationId: "obs-1",
            traceId: "trace-1",
            startTime: new Date("2026-01-01T00:00:00.000Z"),
            endTime: new Date("2026-01-01T00:00:01.000Z"),
            role: "user",
            source: "input",
            parts: [{ type: "text", text: "Hello" }],
          },
        ],
      },
    },
  ],
};

describe("useTraceSampleTranscript", () => {
  beforeEach(() => {
    mocks.useQuery.mockReset();
  });

  it("clears sourceObject and reports too_large even if a transcript payload is present", () => {
    mocks.useQuery.mockReturnValue({
      isSuccess: true,
      isPending: false,
      fetchStatus: "idle",
      error: null,
      data: { transcript: nonEmptyTranscript, cutoff: false, tooLarge: true },
    });

    const { result } = renderHook(() =>
      useTraceSampleTranscript({
        projectId: "project-1",
        sample,
        enabled: true,
      }),
    );

    expect(mocks.useQuery).toHaveBeenCalledWith(
      {
        projectId: "project-1",
        traceId: "trace-1",
        timestamp: sample?.startTime,
        context: "other",
        checkSizeLimit: true,
      },
      { enabled: true },
    );
    expect(result.current.unavailableReason).toBe("too_large");
    expect(result.current.sourceObject).toBeNull();
  });

  it("reports too_large when the server omits the oversized transcript payload", () => {
    mocks.useQuery.mockReturnValue({
      isSuccess: true,
      isPending: false,
      fetchStatus: "idle",
      error: null,
      data: { transcript: null, cutoff: false, tooLarge: true },
    });

    const { result } = renderHook(() =>
      useTraceSampleTranscript({
        projectId: "project-1",
        sample,
        enabled: true,
      }),
    );

    expect(result.current.unavailableReason).toBe("too_large");
    expect(result.current.sourceObject).toBeNull();
  });

  it("maps a normal transcript into sourceObject with no unavailableReason", () => {
    mocks.useQuery.mockReturnValue({
      isSuccess: true,
      isPending: false,
      fetchStatus: "idle",
      error: null,
      data: { transcript: nonEmptyTranscript, cutoff: false, tooLarge: false },
    });

    const { result } = renderHook(() =>
      useTraceSampleTranscript({
        projectId: "project-1",
        sample,
        enabled: true,
      }),
    );

    expect(result.current.unavailableReason).toBeNull();
    expect(result.current.sourceObject).toHaveProperty(
      TRACE_TRANSCRIPT_EVAL_COLUMN,
    );
  });

  it("reports no_messages when an in-bounds transcript has no messages", () => {
    mocks.useQuery.mockReturnValue({
      isSuccess: true,
      isPending: false,
      fetchStatus: "idle",
      error: null,
      data: { transcript: null, cutoff: false, tooLarge: false },
    });

    const { result } = renderHook(() =>
      useTraceSampleTranscript({
        projectId: "project-1",
        sample,
        enabled: true,
      }),
    );

    expect(result.current.unavailableReason).toBe("no_messages");
    expect(result.current.sourceObject).toBeNull();
  });
});
