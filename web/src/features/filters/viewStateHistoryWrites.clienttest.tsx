/* oxlint-disable no-implicit-coercion -- baseline before rule enablement */
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { TableViewPresetTableName, type FilterState } from "@langfuse/shared";
import { useEffect, useState } from "react";
import {
  QueryParamProvider,
  type QueryParamAdapterComponent,
  useQueryParam,
} from "use-query-params";
import { useSidebarFilterState } from "./hooks/useSidebarFilterState";
import type { FilterConfig } from "./lib/filter-config";
import { useTableViewManager } from "../../components/table/table-view-presets/hooks/useTableViewManager";

// LFE-10715: programmatic view-state URL writes (stripping a stale frontend
// system-preset viewId, auto-applying the session default view) must REPLACE
// the current history entry, not push a new one. A push turns the pre-write
// URL into a separate history entry, so the browser Back button lands on it
// and the write re-triggers — Back bounces forward and is unusable.

const mockUseRouter = vi.fn();
const mockCapture = vi.fn();
const mockGetDefaultUseQuery = vi.fn();
const mockGetByIdUseQuery = vi.fn();
const mockViewSelected = vi.fn();

const queryParamStore = new Map<string, unknown>();

/** Every URL write performed through the use-query-params setter, in order. */
const urlParamWrites: Array<{
  key: string;
  value: unknown;
  updateType: string | undefined;
}> = [];

vi.mock("next/router", () => ({
  useRouter: () => mockUseRouter(),
}));

vi.mock("posthog-js/react", () => ({
  usePostHog: () => ({
    capture: mockCapture,
  }),
}));

vi.mock(
  "../../components/table/table-view-presets/components/data-table-view-presets-drawer",
  () => ({
    isSystemPresetId: (id: string | undefined | null) =>
      !!id?.startsWith("__langfuse_"),
  }),
);

vi.mock("../../utils/api", () => ({
  api: {
    TableViewPresets: {
      getDefault: {
        useQuery: (...args: unknown[]) => mockGetDefaultUseQuery(...args),
      },
      getById: {
        useQuery: (...args: unknown[]) => mockGetByIdUseQuery(...args),
      },
    },
  },
}));

vi.mock("use-query-params", async () => {
  const React = require("react");
  const actual = await vi.importActual("use-query-params");

  return {
    ...actual,
    useQueryParam: vi.fn(function useMockQueryParam(key: string) {
      const initialValue = queryParamStore.has(key)
        ? queryParamStore.get(key)
        : null;
      const [value, setValue] = React.useState(initialValue);

      const setQueryValue = React.useCallback(
        (
          next: unknown | ((previous: unknown) => unknown) | null | undefined,
          updateType?: string,
        ) => {
          const previous = queryParamStore.has(key)
            ? queryParamStore.get(key)
            : null;
          const resolved = typeof next === "function" ? next(previous) : next;

          urlParamWrites.push({ key, value: resolved, updateType });

          if (resolved === null || resolved === undefined || resolved === "") {
            queryParamStore.delete(key);
            setValue(null);
            return;
          }

          queryParamStore.set(key, resolved);
          setValue(resolved);
        },
        [key],
      );

      return [value, setQueryValue];
    }),
  };
});

const TEST_FILTER_CONFIG: FilterConfig = {
  tableName: "traces",
  columnDefinitions: [
    {
      id: "name",
      name: "Name",
      type: "stringOptions",
      options: [],
      internal: "name",
    },
  ],
  facets: [
    {
      type: "categorical",
      column: "name",
      label: "Name",
    },
  ],
};

const TEST_FILTERS: FilterState = [
  {
    column: "name",
    type: "stringOptions",
    operator: "any of",
    value: ["checkout"],
  },
];

function ViewManagerHarness({
  tableName = TableViewPresetTableName.SessionDetail,
}: {
  tableName?: TableViewPresetTableName;
}) {
  const [appliedFilters, setAppliedFilters] = useState<FilterState>([]);
  const { selectedViewId, handleSetViewId, applyViewState } =
    useTableViewManager({
      tableName,
      projectId: "project-1",
      stateUpdaters: {
        setFilters: setAppliedFilters,
        setColumnOrder: () => {},
        setColumnVisibility: () => {},
      },
      validationContext: {
        columns: [],
        filterColumnDefinition: TEST_FILTER_CONFIG.columnDefinitions,
      },
      currentFilterState: appliedFilters,
      onViewSelected: mockViewSelected,
    });

  return (
    <div>
      <div data-testid="selected-view-id">{selectedViewId ?? "null"}</div>
      <div data-testid="applied-filter-count">{appliedFilters.length}</div>
      <button
        onClick={() => handleSetViewId("view-1", { updateType: "replaceIn" })}
      >
        set-view-replace
      </button>
      <button onClick={() => handleSetViewId("view-1")}>set-view</button>
      <button
        onClick={() =>
          applyViewState(
            {
              filters: TEST_FILTERS,
              orderBy: null,
              columnOrder: [],
              columnVisibility: {},
            },
            { trigger: "select", viewId: "view-1" },
          )
        }
      >
        apply-view
      </button>
    </div>
  );
}

function FilterStateHarness() {
  const queryFilter = useSidebarFilterState(
    TEST_FILTER_CONFIG,
    { name: ["checkout", "search"] },
    {
      stateLocation: "urlAndSessionStorage",
      sessionFilterContextId: "project-1",
    },
  );

  return (
    <div>
      <pre data-testid="explicit-state">
        {JSON.stringify(queryFilter.explicitFilterState)}
      </pre>
      <button
        onClick={() =>
          queryFilter.setFilterState(TEST_FILTERS, { updateType: "replaceIn" })
        }
      >
        set-filters-replace
      </button>
      <button onClick={() => queryFilter.setFilterState(TEST_FILTERS)}>
        set-filters
      </button>
    </div>
  );
}

describe("view-state URL writes and browser history (LFE-10715)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(useQueryParam).mockReset();
    sessionStorage.clear();
    queryParamStore.clear();
    urlParamWrites.length = 0;

    mockUseRouter.mockReturnValue({
      isReady: true,
      query: {},
    });
    mockGetDefaultUseQuery.mockReturnValue({
      data: null,
      isLoading: false,
    });
    mockGetByIdUseQuery.mockReturnValue({
      data: undefined,
      error: null,
      isSuccess: false,
      isError: false,
    });
  });

  it("resets table state for an explicit view selection, including reapplication", () => {
    render(<ViewManagerHarness />);
    expect(mockViewSelected).not.toHaveBeenCalled();
    fireEvent.click(screen.getByText("apply-view"));
    fireEvent.click(screen.getByText("apply-view"));
    expect(mockViewSelected).toHaveBeenCalledTimes(2);
  });

  it("strips a stale frontend system-preset viewId with a replace, not a push", async () => {
    queryParamStore.set("viewId", "__langfuse_with_io__");
    mockUseRouter.mockReturnValue({
      isReady: true,
      query: { viewId: "__langfuse_with_io__" },
    });

    render(<ViewManagerHarness />);

    await waitFor(() => {
      expect(screen.getByTestId("selected-view-id").textContent).toBe("null");
    });

    const viewIdWrites = urlParamWrites.filter(
      (write) => write.key === "viewId",
    );
    expect(viewIdWrites.length).toBeGreaterThan(0);
    for (const write of viewIdWrites) {
      expect(write).toMatchObject({ value: null, updateType: "replaceIn" });
    }
  });

  it("settles session preset recovery while URL updates are batched", async () => {
    const actual = await vi.importActual<{
      useQueryParam: typeof useQueryParam;
    }>("use-query-params");
    const presetId = "__langfuse_with_io__";
    const recoverPreset = vi.fn(() => {
      if (recoverPreset.mock.calls.length > 20) {
        throw new Error("Session preset recovery did not settle");
      }
    });

    const Adapter: QueryParamAdapterComponent = ({ children }) => {
      const [location, setLocation] = useState({
        search: `?viewId=${presetId}`,
      });
      return children({ location, replace: setLocation, push: setLocation });
    };

    function SessionPresetRecoveryHarness() {
      const viewControllers = useTableViewManager({
        tableName: TableViewPresetTableName.SessionDetail,
        projectId: "project-1",
        stateUpdaters: {
          setColumnOrder: () => {},
          setColumnVisibility: () => {},
        },
      });

      // Session detail restores a matching frontend preset after URL stripping.
      useEffect(() => {
        if (viewControllers.isLoading || viewControllers.selectedViewId) return;
        recoverPreset();
        viewControllers.handleSetViewId(presetId, { updateType: "replaceIn" });
      }, [viewControllers]);

      return (
        <div data-testid="recovered-view-id">
          {viewControllers.selectedViewId ?? "null"}
        </div>
      );
    }

    vi.useFakeTimers();
    try {
      await vi
        .mocked(useQueryParam)
        .withImplementation(actual.useQueryParam, () => {
          render(
            <QueryParamProvider
              adapter={Adapter}
              options={{ enableBatching: true }}
            >
              <SessionPresetRecoveryHarness />
            </QueryParamProvider>,
          );

          act(() => vi.runOnlyPendingTimers());
          act(() => vi.runOnlyPendingTimers());

          expect(screen.getByTestId("recovered-view-id").textContent).toBe(
            presetId,
          );
          expect(recoverPreset).toHaveBeenCalled();
        });
    } finally {
      act(() => vi.runOnlyPendingTimers());
      vi.useRealTimers();
    }
  });

  it("auto-applies a resolved default view with replacements, not pushes", async () => {
    // Personal and project defaults have the same resolved client shape. The
    // manager branches on viewId, not scope, so one regression covers both.
    mockGetDefaultUseQuery.mockReturnValue({
      data: { viewId: "view-1", scope: "user" },
      isLoading: false,
    });
    mockGetByIdUseQuery.mockReturnValue({
      data: {
        id: "view-1",
        name: "Resolved default view",
        tableName: TableViewPresetTableName.Traces,
        orderBy: null,
        filters: TEST_FILTERS,
        columnOrder: [],
        columnVisibility: {},
        searchQuery: "",
      },
      error: null,
      isSuccess: true,
      isError: false,
    });

    render(<ViewManagerHarness tableName={TableViewPresetTableName.Traces} />);

    await waitFor(() => {
      expect(screen.getByTestId("selected-view-id").textContent).toBe("view-1");
      expect(screen.getByTestId("applied-filter-count").textContent).toBe("1");
    });
    expect(mockViewSelected).not.toHaveBeenCalled();

    const viewIdWrites = urlParamWrites.filter(
      (write) => write.key === "viewId",
    );
    // One replace selects the resolved default. A later replace is deliberately
    // queued after its filter state; app-level query-param batching uses this
    // final setter's update type for the combined navigation.
    expect(viewIdWrites.length).toBeGreaterThan(1);
    expect(viewIdWrites.at(-1)).toEqual({
      key: "viewId",
      value: "view-1",
      updateType: "replaceIn",
    });
  });

  it("restores a session-stored resolved default without pushing", async () => {
    sessionStorage.setItem("traces-project-1-viewId", JSON.stringify("view-1"));
    mockGetDefaultUseQuery.mockReturnValue({
      data: undefined,
      isLoading: true,
    });
    mockGetByIdUseQuery.mockReturnValue({
      data: {
        id: "view-1",
        name: "Session-stored resolved default",
        tableName: TableViewPresetTableName.Traces,
        orderBy: null,
        filters: TEST_FILTERS,
        columnOrder: [],
        columnVisibility: {},
        searchQuery: "",
      },
      error: null,
      isSuccess: true,
      isError: false,
    });

    const { rerender } = render(
      <ViewManagerHarness tableName={TableViewPresetTableName.Traces} />,
    );

    expect(screen.getByTestId("selected-view-id").textContent).toBe("null");
    expect(urlParamWrites.filter((write) => write.key === "viewId")).toEqual(
      [],
    );

    mockGetDefaultUseQuery.mockReturnValue({
      data: { viewId: "view-1", scope: "project" },
      isLoading: false,
    });
    rerender(
      <ViewManagerHarness tableName={TableViewPresetTableName.Traces} />,
    );

    await waitFor(() => {
      expect(screen.getByTestId("selected-view-id").textContent).toBe("view-1");
      expect(screen.getByTestId("applied-filter-count").textContent).toBe("1");
    });

    const viewIdWrites = urlParamWrites.filter(
      (write) => write.key === "viewId",
    );
    expect(viewIdWrites.length).toBeGreaterThan(1);
    for (const write of viewIdWrites) {
      expect(write.updateType).toBe("replaceIn");
    }
  });

  it("forwards a replaceIn updateType through handleSetViewId", async () => {
    render(<ViewManagerHarness tableName={TableViewPresetTableName.Traces} />);

    fireEvent.click(screen.getByRole("button", { name: "set-view-replace" }));

    await waitFor(() => {
      expect(
        urlParamWrites.filter((write) => write.key === "viewId"),
      ).toContainEqual({
        key: "viewId",
        value: "view-1",
        updateType: "replaceIn",
      });
    });
  });

  it("keeps user-initiated view selection on the default (push) updateType", async () => {
    render(<ViewManagerHarness tableName={TableViewPresetTableName.Traces} />);

    fireEvent.click(screen.getByRole("button", { name: "set-view" }));

    await waitFor(() => {
      expect(
        urlParamWrites.filter((write) => write.key === "viewId"),
      ).toContainEqual({
        key: "viewId",
        value: "view-1",
        updateType: undefined,
      });
    });
  });

  it("forwards a replaceIn updateType through setFilterState", async () => {
    render(<FilterStateHarness />);

    fireEvent.click(
      screen.getByRole("button", { name: "set-filters-replace" }),
    );

    await waitFor(() => {
      const filterWrites = urlParamWrites.filter(
        (write) => write.key === "filter",
      );
      expect(filterWrites.length).toBeGreaterThan(0);
      expect(filterWrites.at(-1)?.updateType).toBe("replaceIn");
    });
  });

  it("sanitizes a non-canonical URL filter with a replace, not a push", async () => {
    // A bookmarked/shared URL can carry a filter that decodes to a different
    // canonical form (display-name column, alias, migrated legacy shape). The
    // sanitize effect rewrites the URL on mount — a programmatic correction
    // that must not mint a history entry, or Back bounces off it re-firing
    // the sanitize (same LFE-10715 class as the viewId writes).
    const { encodeFiltersGeneric } = await import("@langfuse/shared");
    const canonical = encodeFiltersGeneric(TEST_FILTERS);
    expect(canonical.startsWith("name;")).toBe(true);
    const nonCanonical = canonical.replace(/^name;/, "Name;");
    queryParamStore.set("filter", nonCanonical);
    mockUseRouter.mockReturnValue({
      isReady: true,
      query: { filter: nonCanonical },
    });

    render(<FilterStateHarness />);

    await waitFor(() => {
      const filterWrites = urlParamWrites.filter(
        (write) => write.key === "filter",
      );
      expect(filterWrites.length).toBeGreaterThan(0);
      expect(filterWrites.at(-1)).toMatchObject({
        value: canonical,
        updateType: "replaceIn",
      });
    });
  });

  it("keeps user-initiated filter edits on the default (push) updateType", async () => {
    render(<FilterStateHarness />);

    fireEvent.click(screen.getByRole("button", { name: "set-filters" }));

    await waitFor(() => {
      const filterWrites = urlParamWrites.filter(
        (write) => write.key === "filter",
      );
      expect(filterWrites.length).toBeGreaterThan(0);
      expect(filterWrites.at(-1)?.updateType).toBeUndefined();
    });
  });
});
