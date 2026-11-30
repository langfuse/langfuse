import { describe, expect, it } from "vitest";

import { awaitSampleStep } from "./awaitSampleStep";
import { resolveAwaitedSample } from "./resolveAwaitedSample";

describe("awaitSampleStep", () => {
  it("lands on the first match of a trace that was still loading when stepped into", () => {
    const current = { id: "a-1", traceId: "a" };
    const early = { id: "b-early", traceId: "b" };
    const late = { id: "b-late", traceId: "b" };
    const loading = {
      scope: "filters",
      selectedId: "a-1",
      nextTrace: { id: "b", isSettled: false },
    };

    // Only the trace's later match is in the loaded pages.
    const awaited = awaitSampleStep(late, loading);
    expect(awaited).toEqual({ scope: "filters", fromId: "a-1", traceId: "b" });
    expect(resolveAwaitedSample(awaited, loading, [current, late])).toEqual({
      status: "waiting",
    });

    const settled = { ...loading, nextTrace: { id: "b", isSettled: true } };
    const samples = [current, early, late];
    expect(resolveAwaitedSample(awaited, settled, samples)).toEqual({
      status: "landed",
      sample: early,
    });
    // The user picked another sample, or changed the filter, while the step waited.
    expect(
      resolveAwaitedSample(awaited, { ...settled, selectedId: "a-0" }, samples),
    ).toEqual({ status: "dropped" });
    expect(
      resolveAwaitedSample(awaited, { ...loading, scope: "other" }, samples),
    ).toEqual({ status: "dropped" });
  });
});
