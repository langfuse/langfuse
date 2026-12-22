import { renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { usePrefetchObservation } from "@/src/features/traces/hooks/usePrefetchObservation";

const mocks = vi.hoisted(() => ({
  isV4: true,
  batchIOPrefetch: vi.fn(),
  byIdPrefetch: vi.fn(),
}));

vi.mock("@/src/features/events/hooks/useReadPath", () => ({
  useReadPath: () => ({ isV4: mocks.isV4 }),
}));

vi.mock("@/src/utils/api", () => ({
  sendAsPostOption: {},
  api: {
    useUtils: () => ({
      events: {
        batchIO: { prefetch: mocks.batchIOPrefetch },
      },
      observations: {
        byId: { prefetch: mocks.byIdPrefetch },
      },
    }),
  },
}));

describe("usePrefetchObservation", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.isV4 = true;
  });

  it("silences global error toasts on both v4 and v3 observation hover prefetches", () => {
    const startTime = new Date("2026-08-12T00:00:00.000Z");
    const { result: v4Result } = renderHook(() =>
      usePrefetchObservation({ projectId: "proj-1" }),
    );
    v4Result.current.prefetch("obs-1", "trace-1", startTime);

    expect(mocks.batchIOPrefetch).toHaveBeenCalledWith(
      expect.objectContaining({ projectId: "proj-1", traceId: "trace-1" }),
      expect.objectContaining({ meta: { silentAllErrors: true } }),
    );

    mocks.isV4 = false;
    const { result: v3Result } = renderHook(() =>
      usePrefetchObservation({ projectId: "proj-1" }),
    );
    v3Result.current.prefetch("obs-1", "trace-1", startTime);

    expect(mocks.byIdPrefetch).toHaveBeenCalledWith(
      expect.objectContaining({
        observationId: "obs-1",
        traceId: "trace-1",
        projectId: "proj-1",
      }),
      expect.objectContaining({ meta: { silentAllErrors: true } }),
    );
  });
});
