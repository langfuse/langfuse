import { act, renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  bulkInputs: [] as any[],
  perColumnInputs: [] as any[],
  perColumnData: {} as Record<string, Record<string, unknown>>,
}));

vi.mock("@/src/utils/api", () => ({
  api: {
    events: {
      filterOptions: {
        useQuery: (input: any) => {
          mocks.bulkInputs.push(input);
          return {
            data: { environment: [{ value: "production", count: 10 }] },
            isFetching: false,
            isPlaceholderData: false,
            isError: false,
            isPending: false,
          };
        },
      },
    },
    topics: {
      setupTraceNames: {
        useQuery: () => ({ data: [{ value: "chat", count: 5 }] }),
      },
    },
    useQueries: (
      build: (t: any) => unknown[],
      opts: { combine: (results: any[]) => unknown },
    ) => {
      const descriptors = build({
        events: {
          filterOptions: (input: any) => {
            mocks.perColumnInputs.push(input);
            return { input };
          },
        },
      });
      const results = descriptors.map((descriptor: any) => ({
        data: mocks.perColumnData[descriptor.input.columns[0]] ?? {},
        isFetching: false,
        isError: false,
      }));
      return opts.combine(results);
    },
  },
}));

import { useTopicResultsTraceSuggestions } from "./useTopicTraceFilter";

describe("useTopicResultsTraceSuggestions", () => {
  beforeEach(() => {
    mocks.bulkInputs = [];
    mocks.perColumnInputs = [];
    mocks.perColumnData = {};
  });

  it("loads only non-score eager columns up front and fetches tags on demand", () => {
    mocks.perColumnData.traceTags = {
      traceTags: [{ value: "billing" }],
    };

    const { result } = renderHook(() => useTopicResultsTraceSuggestions("p"));

    const bulk = mocks.bulkInputs.at(-1);
    expect(bulk.columns).toEqual(["environment", "name", "type", "level"]);
    expect(bulk.columns).not.toContain("scores_avg");
    expect(bulk.columns).not.toContain("trace_scores_avg");
    expect(mocks.perColumnInputs).toHaveLength(0);

    act(() => result.current.onRequestColumns(["tags"]));

    expect(mocks.perColumnInputs.map((q) => q.columns)).toEqual([
      ["traceTags"],
    ]);
    expect(result.current.observed?.tags).toEqual([{ value: "billing" }]);
  });
});
