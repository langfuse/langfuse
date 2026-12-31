import { act, renderHook } from "@testing-library/react";
import { QueryParamProvider } from "use-query-params";
import { WindowHistoryAdapter } from "use-query-params/adapters/window";
import { vi } from "vitest";
import { useDatasetRunsCompare } from "./useDatasetRunsCompare";

const runsQuery = vi.hoisted(() => vi.fn());
vi.mock("@/src/utils/api", () => ({
  api: {
    datasets: {
      byId: { useQuery: () => ({ data: {} }) },
      baseRunDataByDatasetId: { useQuery: runsQuery },
    },
    useUtils: () => ({
      datasets: { baseRunDataByDatasetId: { invalidate: vi.fn() } },
    }),
  },
}));

it("shows a new experiment once while waiting for the refreshed run list", async () => {
  runsQuery.mockReturnValue({ data: [] });
  const { result, rerender } = renderHook(
    () => useDatasetRunsCompare("project", "dataset"),
    {
      wrapper: ({ children }) => (
        <QueryParamProvider adapter={WindowHistoryAdapter}>
          {children}
        </QueryParamProvider>
      ),
    },
  );

  await act(() =>
    result.current.handleExperimentSettled({
      success: true,
      datasetId: "dataset",
      runId: "run-1",
      runName: "Draft",
    }),
  );
  expect(result.current.runs).toEqual([{ key: "run-1", value: "Draft" }]);

  runsQuery.mockReturnValue({
    data: [
      { id: "run-1", name: "Saved" },
      { id: "run-2", name: "Draft" },
    ],
  });
  rerender();
  expect(result.current.runs).toEqual([
    { key: "run-1", value: "Saved" },
    { key: "run-2", value: "Draft" },
  ]);
});
