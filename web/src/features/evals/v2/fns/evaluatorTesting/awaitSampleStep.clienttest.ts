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
    expect(
      resolveAwaitedSample(awaited, loading, [current, late]),
    ).toBeUndefined();

    const settled = { ...loading, nextTrace: { id: "b", isSettled: true } };
    expect(resolveAwaitedSample(awaited, settled, [current, early, late])).toBe(
      early,
    );
    // The user picked another sample while the step waited.
    expect(
      resolveAwaitedSample(awaited, { ...settled, selectedId: "a-0" }, [
        current,
        early,
        late,
      ]),
    ).toBeUndefined();
  });
});
