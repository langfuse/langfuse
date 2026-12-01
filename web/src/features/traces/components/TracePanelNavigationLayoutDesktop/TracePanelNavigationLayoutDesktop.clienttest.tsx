/** @vitest-environment jsdom */
import { cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { TracePanelNavigationLayoutDesktop } from "./TracePanelNavigationLayoutDesktop";

const navigationContext = vi.hoisted(() => ({
  isNavigationPanelCollapsed: false,
  handleTogglePanel: vi.fn(),
}));

vi.mock("../TraceLayoutDesktop", () => ({
  useDesktopLayoutContext: () => navigationContext,
}));
vi.mock("../TracePanelNavigationHeader/TracePanelNavigationHeader", () => ({
  TracePanelNavigationHeader: () => <div data-testid="nav-header" />,
}));
afterEach(() => {
  cleanup();
});

describe("TracePanelNavigationLayoutDesktop", () => {
  it("renders the loading layout without TraceDataProvider", () => {
    const view = render(
      <TracePanelNavigationLayoutDesktop isLoading>
        <div>placeholder-content</div>
      </TracePanelNavigationLayoutDesktop>,
    );
    expect(view.getByTestId("nav-header")).toBeInTheDocument();
    expect(view.getByText("placeholder-content")).toBeInTheDocument();
  });
});
