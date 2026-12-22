import { dashboardLogYAxisState } from "./dashboardLogYAxisState.pure";

it("uses the saved scale until the card overrides it", () => {
  expect(
    dashboardLogYAxisState({
      chartType: "LINE_TIME_SERIES",
      persisted: "log",
    }),
  ).toMatchObject({
    yScale: "symlog",
    menuTitle: "Use linear scale",
    showBadge: true,
  });
  expect(
    dashboardLogYAxisState({
      chartType: "LINE_TIME_SERIES",
      persisted: "log",
      override: "linear",
    }),
  ).toMatchObject({
    yScale: "linear",
    menuTitle: "Use log scale",
    showBadge: false,
  });
  expect(
    dashboardLogYAxisState({
      chartType: "BAR_TIME_SERIES",
      persisted: "log",
      override: "log",
    }).yScale,
  ).toBe("linear");
});
