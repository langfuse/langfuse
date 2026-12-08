import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { AddWidgetDialog } from "./AddWidgetDialog";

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
