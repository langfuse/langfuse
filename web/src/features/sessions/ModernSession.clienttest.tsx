import {
  fireEvent,
  render as renderWithOptions,
  screen,
} from "@testing-library/react";
import { type ComponentProps, type ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ModernSession } from "@/src/features/sessions/ModernSession";
import { LayerProvider } from "@/src/context/LayerContext/LayerContext";

const render = (ui: ReactNode) =>
  renderWithOptions(ui, { wrapper: LayerProvider });

vi.mock("@/src/features/sessions/ConnectedSessionListBody", () => ({
  ConnectedSessionListBody: () => <div>List body</div>,
}));

vi.mock(
  "@/src/features/sessions/components/ConnectedModernSessionBodyTimeline/ConnectedModernSessionBodyTimeline",
  () => ({
    ConnectedModernSessionBodyTimeline: () => <div>Timeline body</div>,
  }),
);

const defaultProps = {
  viewMode: "conversational",
  viewTabs: {
    value: "messages",
    hasUnsavedView: false,
    isMessagesPinned: true,
    savedViews: [],
    onManageViews: vi.fn(),
    onUnpin: vi.fn(),
    onRemoveUnsaved: vi.fn(),
    onEditUnsaved: vi.fn(),
    onValueChange: vi.fn(),
    onCreate: vi.fn(),
    canManageViews: true,
    onViewAction: vi.fn(),
  },
  session: {
    minTimestamp: new Date("2026-01-01T00:00:00.000Z"),
    maxTimestamp: new Date("2026-01-01T00:00:01.000Z"),
  },
  tracesState: { type: "loaded", traces: [] } as const,
  projectId: "project-id",
  sessionId: "session-id",
  openPeek: vi.fn(),
  traceCommentCounts: undefined,
  filterState: [],
  filterMeasurementKey: "filters",
  onFilterObservationByName: vi.fn(),
} satisfies ComponentProps<typeof ModernSession>;

describe("ModernSession", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubGlobal(
      "ResizeObserver",
      class {
        observe = vi.fn();
        unobserve = vi.fn();
        disconnect = vi.fn();
      },
    );
  });
  afterEach(() => vi.unstubAllGlobals());

  it("merges the session tree and custom views into one tab bar", () => {
    const onViewChange = vi.fn();
    render(
      <ModernSession
        {...defaultProps}
        navigation={{
          activeView: "trace",
          onViewChange,
        }}
        treeContent={<div>Session tree</div>}
        viewTabs={{
          ...defaultProps.viewTabs,
          savedViews: [{ id: "custom-view", name: "My view", canEdit: true }],
        }}
      />,
    );

    expect(screen.getAllByRole("tablist")).toHaveLength(1);
    expect(screen.getByRole("tab", { name: "Session" })).toHaveAttribute(
      "data-state",
      "active",
    );
    expect(
      screen.queryByRole("tab", { name: "Trace" }),
    ).not.toBeInTheDocument();
    expect(screen.getByText("Session tree")).toBeInTheDocument();
    expect(screen.queryByText("Timeline body")).not.toBeInTheDocument();

    fireEvent.mouseDown(screen.getByRole("tab", { name: "My view" }), {
      button: 0,
      ctrlKey: false,
    });
    expect(defaultProps.viewTabs.onValueChange).toHaveBeenCalledWith(
      "custom-view",
    );
    expect(onViewChange).toHaveBeenCalledWith("messages");
  });

  it("returns to the session tree without changing the selected custom view", () => {
    const onViewChange = vi.fn();
    render(
      <ModernSession
        {...defaultProps}
        navigation={{
          activeView: "messages",
          onViewChange,
        }}
        treeContent={<div>Session tree</div>}
      />,
    );

    expect(screen.getByText("Timeline body")).toBeInTheDocument();
    expect(screen.queryByText("Session tree")).not.toBeInTheDocument();
    fireEvent.mouseDown(screen.getByRole("tab", { name: "Session" }), {
      button: 0,
      ctrlKey: false,
    });
    expect(onViewChange).toHaveBeenCalledWith("trace");
    expect(defaultProps.viewTabs.onValueChange).not.toHaveBeenCalled();
  });

  it("shows a recovery action when every view is unpinned", () => {
    render(
      <ModernSession
        {...defaultProps}
        viewTabs={{
          ...defaultProps.viewTabs,
          value: "",
          isMessagesPinned: false,
        }}
      />,
    );
    expect(screen.queryByRole("tab")).not.toBeInTheDocument();
    expect(
      screen.getByRole("heading", { name: "No pinned views" }),
    ).toBeInTheDocument();
    fireEvent.click(
      screen.getAllByRole("button", { name: "Manage views" })[1]!,
    );
    expect(defaultProps.viewTabs.onManageViews).toHaveBeenCalledOnce();
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
  });

  it("shows an unsaved tab and save action even without filters", () => {
    const onSave = vi.fn();
    render(
      <ModernSession
        {...defaultProps}
        viewTabs={{
          ...defaultProps.viewTabs,
          value: "unsaved",
          hasUnsavedView: true,
        }}
        customization={{
          activeFilterCount: 0,
          onCustomizeView: vi.fn(),
          onClearFilters: vi.fn(),
        }}
        onSaveView={onSave}
      />,
    );
    expect(screen.getByRole("tab", { name: "Unsaved view" })).toHaveAttribute(
      "data-state",
      "active",
    );
    expect(
      screen.queryByText(
        "Filters are active. Some session data may be hidden.",
      ),
    ).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Save view" }));
    expect(onSave).toHaveBeenCalled();
  });

  it.each(["unsaved", "saved-view"])(
    "only shows Clear filters for unsaved views (selected: %s)",
    (value) => {
      const onClearFilters = vi.fn();
      render(
        <ModernSession
          {...defaultProps}
          viewTabs={{
            ...defaultProps.viewTabs,
            value,
            hasUnsavedView: value === "unsaved",
          }}
          customization={{
            activeFilterCount: 1,
            onCustomizeView: vi.fn(),
            onClearFilters,
          }}
        />,
      );
      expect(
        screen.getByRole("button", { name: "Edit filters" }),
      ).toBeInTheDocument();
      if (value === "unsaved") {
        expect(screen.getByRole("status")).toHaveTextContent(
          "Filters are active.",
        );
        fireEvent.click(screen.getByRole("button", { name: "Clear filters" }));
        expect(onClearFilters).toHaveBeenCalledOnce();
      } else {
        expect(screen.getByRole("status")).toHaveTextContent(
          "A custom view is active.",
        );
        expect(screen.getByRole("status")).not.toHaveTextContent(
          "Filters are active.",
        );
        expect(
          screen.queryByRole("button", { name: "Clear filters" }),
        ).not.toBeInTheDocument();
      }
    },
  );

  it("renders the list body with the shared header when selected", () => {
    render(<ModernSession {...defaultProps} viewMode="list" />);

    expect(screen.getByText("List body")).toBeInTheDocument();
    expect(screen.queryByText("Timeline body")).not.toBeInTheDocument();
  });

  it("keeps legacy filters clearable when editing is unavailable", () => {
    const onClearFilters = vi.fn();
    render(
      <ModernSession
        {...defaultProps}
        viewMode="list"
        canEditFilters={false}
        viewTabs={{
          ...defaultProps.viewTabs,
          value: "unsaved",
          hasUnsavedView: true,
          onEditUnsaved: undefined,
          onCreate: undefined,
        }}
        customization={{
          activeFilterCount: 1,
          onCustomizeView: vi.fn(),
          onClearFilters,
        }}
      />,
    );
    expect(screen.getByRole("status")).toHaveTextContent(
      "Clear them to edit or save",
    );
    expect(screen.queryByRole("button", { name: "Edit filters" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Save view" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Clear filters" }));
    expect(onClearFilters).toHaveBeenCalledOnce();
  });

  it("renders the timeline, including public access", () => {
    render(<ModernSession {...defaultProps} />);

    expect(screen.getByText("Timeline body")).toBeInTheDocument();
  });
});
