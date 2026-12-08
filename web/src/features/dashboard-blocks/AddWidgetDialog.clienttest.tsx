import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { AddWidgetDialog } from "./AddWidgetDialog";
import { DashboardBlocksProvider } from "./DashboardBlocksProvider";
import { DashboardBlocksAddMenu } from "./DashboardBlocksAddMenu";

const capabilities = vi.hoisted(() => ({
  isPending: true,
  isError: false,
  data: { multiQuery: true, markdown: true },
  refetch: vi.fn(),
}));
vi.mock("./useDashboardBlockCapabilities", () => ({
  useDashboardBlockCapabilities: () => capabilities,
}));
vi.mock("./DashboardBlockEditor", () => ({ DashboardBlockEditor: vi.fn() }));

afterEach(cleanup);

it("keeps the requested dialog open through loading and failure before enabling creation", () => {
  const props = {
    open: true,
    onOpenChange: vi.fn(),
    chartTypes: [{ id: "NUMBER", name: "Big number", illustration: "NUMBER" }],
    templates: [],
    widgets: [],
    onSelectChartType: vi.fn(),
    onSelectTemplate: vi.fn(),
    onSelectWidget: vi.fn(),
    onOpenList: vi.fn(),
  };
  const retry = vi.fn();
  const { rerender } = render(
    <AddWidgetDialog {...props} availability={{ type: "loading" }} />,
  );
  expect(screen.getByRole("dialog")).toBeVisible();
  expect(screen.getByRole("status")).toHaveTextContent(
    "Loading widget options",
  );
  expect(
    screen.queryByRole("button", { name: "Big number" }),
  ).not.toBeInTheDocument();

  rerender(
    <AddWidgetDialog
      {...props}
      availability={{
        type: "unavailable",
        message: "Could not load widget permissions.",
        onRetry: retry,
      }}
    />,
  );
  expect(screen.getByRole("alert")).toHaveTextContent(
    "Could not load widget permissions.",
  );
  expect(
    screen.queryByRole("button", { name: "Big number" }),
  ).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Try again" }));
  expect(retry).toHaveBeenCalledOnce();

  rerender(<AddWidgetDialog {...props} />);
  expect(screen.getByRole("button", { name: "Big number" })).toBeVisible();
});

it("waits for the dashboard before enabling the add action, even with cached capabilities", () => {
  const onAdd = vi.fn();
  const content = (dashboardReady: boolean) => (
    <DashboardBlocksProvider
      projectId="project"
      dashboardId="dashboard"
      dashboardReady={dashboardReady}
      canEdit
      readPath="v4"
      dateRange={undefined}
      filterState={[]}
      widgets={[]}
    >
      <DashboardBlocksAddMenu text="Add widget" onExistingWidget={onAdd} />
    </DashboardBlocksProvider>
  );
  capabilities.isPending = false;
  const { rerender } = render(content(false));
  const add = screen.getByRole("button", { name: "Add widget" });
  expect(add).toBeDisabled();
  fireEvent.click(add);
  expect(onAdd).not.toHaveBeenCalled();

  capabilities.isPending = true;
  rerender(content(true));
  expect(add).toBeDisabled();

  capabilities.isPending = false;
  rerender(content(true));
  expect(add).toBeEnabled();
  fireEvent.click(add);
  expect(onAdd).toHaveBeenCalledOnce();
});
