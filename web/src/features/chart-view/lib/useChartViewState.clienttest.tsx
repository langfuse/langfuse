import { act, renderHook } from "@testing-library/react";
import { type PropsWithChildren } from "react";
import { QueryParamProvider } from "use-query-params";
import { WindowHistoryAdapter } from "use-query-params/adapters/window";
import { useChartViewState } from "./useChartViewState";

function Wrapper({ children }: PropsWithChildren) {
  return (
    <QueryParamProvider adapter={WindowHistoryAdapter}>
      {children}
    </QueryParamProvider>
  );
}

it("updates the implicit chart type with the metric and preserves explicit choices", () => {
  window.history.replaceState(null, "", "/?eventsView=chart");
  const { result } = renderHook(useChartViewState, { wrapper: Wrapper });
  const chartTypeParam = () =>
    new URLSearchParams(window.location.search).get("chartType");

  expect(result.current.config.chartType).toBe("BAR_TIME_SERIES");
  act(() => result.current.setConfig({ metric: "latency" }));
  expect(result.current.config.chartType).toBe("LINE_TIME_SERIES");
  expect(chartTypeParam()).toBeNull();

  act(() => result.current.setConfig({ chartType: "BAR_TIME_SERIES" }));
  expect(result.current.config.chartType).toBe("BAR_TIME_SERIES");
  act(() => result.current.setConfig({ metric: "count" }));
  expect(chartTypeParam()).toBe("BAR_TIME_SERIES");

  act(() => result.current.setConfig({ chartType: "LINE_TIME_SERIES" }));
  act(() => result.current.setConfig({ metric: "latency" }));
  expect(result.current.config.chartType).toBe("LINE_TIME_SERIES");
  expect(chartTypeParam()).toBe("LINE_TIME_SERIES");
});
