import { fireEvent, render, screen } from "@testing-library/react";
import { vi } from "vitest";
import type { ColumnDefinition } from "@langfuse/shared";
import { ExperimentDisplaySettings } from "@/src/features/experiments/components/ExperimentDisplaySettings";
import { DataTableToolbar } from "@/src/components/table/data-table-toolbar";
import { LayerProvider } from "@/src/context/LayerContext/LayerContext";
import { useEventsSearchBar } from "@/src/features/search-bar/hooks/useEventsSearchBar";
import { useStore } from "zustand";

const captureSpy = vi.fn();

beforeEach(() => {
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
});
vi.mock("posthog-js/react", () => ({
  usePostHog: () => ({ capture: captureSpy }),
}));

function MobileSearchHarness() {
  const { store } = useEventsSearchBar({
    tableName: "test-table",
    enabled: true,
    isV4: false,
    filterState: [],
    searchQuery: null,
    searchType: ["id"],
    observed: undefined,
    setFilterState: vi.fn(),
    setSearchQuery: vi.fn(),
    setSearchType: vi.fn(),
  });
  const draft = useStore(store, (state) => state.draft);

  return (
    <input
      aria-label="Mobile search"
      value={draft}
      onChange={(event) =>
        store.getState().actions.setDraft(event.target.value)
      }
    />
  );
}

describe("DataTableToolbar presentation controls", () => {
  const settingsProps = {
    columns: [],
    tableName: "test-table",
    columnVisibility: {},
    setColumnVisibility: vi.fn(),
    rowHeight: "s" as const,
    setRowHeight: vi.fn(),
  };

  it("renders Columns and row height as separate controls by default", () => {
    render(<DataTableToolbar {...settingsProps} />);

    expect(
      screen.getByRole("button", { name: /^Columns/ }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Table settings" }),
    ).not.toBeInTheDocument();
  });

  it("opens display settings independently of the column picker", async () => {
    const onDiffModeChange = vi.fn();
    render(
      <DataTableToolbar
        {...settingsProps}
        toolbarSettings={
          <ExperimentDisplaySettings
            layout="grid"
            onLayoutChange={vi.fn()}
            diffMode="comparison"
            onDiffModeChange={onDiffModeChange}
            itemVisibility="all"
            onItemVisibilityChange={vi.fn()}
            hasComparisons
            hasBaseline
          />
        }
      />,
      { wrapper: LayerProvider },
    );

    expect(
      screen.queryByRole("menuitemradio", { name: "Off — values only" }),
    ).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Display" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: "Diff" }));
    fireEvent.click(
      await screen.findByRole("menuitemradio", { name: "Off — values only" }),
    );
    expect(onDiffModeChange).toHaveBeenCalledExactlyOnceWith("off");
    fireEvent.click(await screen.findByRole("button", { name: /^Columns/ }));
    expect(await screen.findByRole("dialog")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Row height" })).toBeVisible();
    expect(screen.getByRole("button", { name: "Display" })).toBeVisible();
  });

  function openRowHeightMenu() {
    fireEvent.click(screen.getByRole("button", { name: /Row height/ }));
    return screen.findByRole("menu");
  }

  it("keeps the row-height menu to the presets unless a free height is enabled", async () => {
    render(<DataTableToolbar {...settingsProps} />, { wrapper: LayerProvider });
    await openRowHeightMenu();

    expect(
      screen.getByRole("menuitemcheckbox", { name: "Small" }),
    ).toBeChecked();
    expect(
      screen.queryByRole("menuitemcheckbox", { name: /^Custom/ }),
    ).not.toBeInTheDocument();
  });

  it("shows Custom as its own row-height state and restores it from the menu", async () => {
    const setRowHeight = vi.fn();
    const onSelect = vi.fn();
    render(
      <DataTableToolbar
        {...settingsProps}
        rowHeight="l"
        setRowHeight={setRowHeight}
        customRowHeight={{
          active: true,
          rememberedPx: 640,
          onSelect,
        }}
      />,
      { wrapper: LayerProvider },
    );
    await openRowHeightMenu();

    expect(
      screen.getByRole("menuitemcheckbox", { name: "Custom (640px)" }),
    ).toBeChecked();
    expect(
      screen.getByRole("menuitemcheckbox", { name: "Large" }),
    ).not.toBeChecked();

    fireEvent.click(screen.getByRole("menuitemcheckbox", { name: "Small" }));
    expect(setRowHeight).toHaveBeenCalledExactlyOnceWith("s");

    fireEvent.click(
      screen.getByRole("menuitemcheckbox", { name: "Custom (640px)" }),
    );
    // Already the active height, so choosing it again is a no-op.
    expect(onSelect).not.toHaveBeenCalled();
  });

  it("returns to a remembered custom height from the menu", async () => {
    const onSelect = vi.fn();
    render(
      <DataTableToolbar
        {...settingsProps}
        rowHeight="m"
        customRowHeight={{
          active: false,
          rememberedPx: 800,
          onSelect,
        }}
      />,
      { wrapper: LayerProvider },
    );
    await openRowHeightMenu();

    expect(
      screen.getByRole("menuitemcheckbox", { name: "Medium" }),
    ).toBeChecked();
    const custom = screen.getByRole("menuitemcheckbox", {
      name: "Custom (800px)",
    });
    expect(custom).not.toBeChecked();
    fireEvent.click(custom);
    expect(onSelect).toHaveBeenCalledOnce();
  });

  it("hides Custom until a row has been dragged", async () => {
    render(
      <DataTableToolbar
        {...settingsProps}
        customRowHeight={{
          active: false,
          rememberedPx: null,
          onSelect: vi.fn(),
        }}
      />,
      { wrapper: LayerProvider },
    );
    await openRowHeightMenu();

    expect(
      screen.queryByRole("menuitemcheckbox", { name: /^Custom/ }),
    ).not.toBeInTheDocument();
  });

  it("opens legacy filters and search together in the mobile sheet", () => {
    captureSpy.mockClear();
    const filterColumns: ColumnDefinition[] = [
      {
        id: "status",
        name: "Status",
        type: "stringOptions",
        internal: "status",
        options: [{ value: "active" }],
      },
    ];

    render(
      <DataTableToolbar
        columns={[]}
        tableName="test-table"
        filterColumnDefinition={filterColumns}
        filterState={[]}
        setFilterState={vi.fn()}
        mobileSearch={<MobileSearchHarness />}
      />,
    );

    fireEvent.click(screen.getAllByRole("button", { name: "Filters" })[0]!);

    expect(screen.getByRole("dialog", { name: "Filters" })).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Add filter" }),
    ).toBeInTheDocument();

    fireEvent.change(screen.getByRole("textbox", { name: "Mobile search" }), {
      target: { value: "unsubmitted draft" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Close filters" }));
    fireEvent.click(screen.getAllByRole("button", { name: "Filters" })[0]!);

    expect(screen.getByRole("textbox", { name: "Mobile search" })).toHaveValue(
      "unsubmitted draft",
    );
    expect(
      captureSpy.mock.calls.filter(
        ([event]) => event === "filters:sidebar_toggled",
      ),
    ).toEqual([
      [
        "filters:sidebar_toggled",
        {
          tableName: "test-table",
          isV4: false,
          open: true,
          trigger: "toolbar",
        },
        undefined,
      ],
      [
        "filters:sidebar_toggled",
        {
          tableName: "test-table",
          isV4: false,
          open: false,
          trigger: "header",
        },
        undefined,
      ],
      [
        "filters:sidebar_toggled",
        {
          tableName: "test-table",
          isV4: false,
          open: true,
          trigger: "toolbar",
        },
        undefined,
      ],
    ]);
  });
});
