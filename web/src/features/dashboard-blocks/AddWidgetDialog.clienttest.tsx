import { type ComponentProps } from "react";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { AddWidgetDialog } from "./AddWidgetDialog";
import { DashboardBlocksProvider } from "./DashboardBlocksProvider";
import { DashboardBlocksAddMenu } from "./DashboardBlocksAddMenu";
import { useDashboardBlocks } from "./dashboard-block-context";

function AuthoringStatus() {
  const { capabilitiesError, retryCapabilities } = useDashboardBlocks();
  return (
    <>
      <output>{capabilitiesError}</output>
      <button onClick={retryCapabilities}>Retry loading</button>
    </>
  );
}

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
  const content = (
    dashboardState: ComponentProps<
      typeof DashboardBlocksProvider
    >["dashboardState"],
  ) => (
    <DashboardBlocksProvider
      projectId="project"
      dashboardId="dashboard"
      dashboardState={dashboardState}
      canEdit
      readPath="v4"
      dateRange={undefined}
      filterState={[]}
      widgets={[]}
    >
      <DashboardBlocksAddMenu text="Add widget" onExistingWidget={onAdd} />
      <AuthoringStatus />
    </DashboardBlocksProvider>
  );
  capabilities.isPending = false;
  const { rerender } = render(content({ status: "loading" }));
  const add = screen.getByRole("button", { name: "Add widget" });
  expect(add).toBeDisabled();
  fireEvent.click(add);
  expect(onAdd).not.toHaveBeenCalled();

  const retryDashboard = vi.fn();
  rerender(content({ status: "error", retry: retryDashboard }));
  expect(add).toBeEnabled();
  expect(screen.getByRole("status")).toHaveTextContent(
    "dashboard could not be loaded",
  );
  fireEvent.click(screen.getByRole("button", { name: "Retry loading" }));
  expect(retryDashboard).toHaveBeenCalledOnce();
  expect(capabilities.refetch).not.toHaveBeenCalled();

  rerender(content({ status: "loading" }));
  expect(add).toBeDisabled();

  capabilities.isPending = true;
  rerender(content({ status: "ready" }));
  expect(add).toBeDisabled();

  capabilities.isPending = false;
  rerender(content({ status: "ready" }));
  expect(add).toBeEnabled();
  fireEvent.click(add);
  expect(onAdd).toHaveBeenCalledOnce();
});

it("shows the Halo field disabled while AI features are off", () => {
  const onOpenSettings = vi.fn();
  render(
    <AddWidgetDialog
      open
      onOpenChange={vi.fn()}
      halo={{ status: "aiFeaturesOff", onOpenSettings }}
      chartTypes={[]}
      templates={[]}
      widgets={[]}
      onSelectChartType={vi.fn()}
      onSelectTemplate={vi.fn()}
      onSelectWidget={vi.fn()}
      onOpenList={vi.fn()}
    />,
  );

  expect(
    screen.getByRole("textbox", { name: "Describe the widget you want" }),
  ).toBeDisabled();
  expect(
    screen.getByRole("button", { name: "Add with Langfuse Halo" }),
  ).toBeDisabled();
  fireEvent.click(
    screen.getByRole("button", { name: "Enable in organization settings" }),
  );
  expect(onOpenSettings).toHaveBeenCalledOnce();
});
