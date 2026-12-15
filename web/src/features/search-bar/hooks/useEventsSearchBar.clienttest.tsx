import { act, renderHook } from "@testing-library/react";
import { type ReactNode, useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { FilterState, TracingSearchType } from "@langfuse/shared";

import { DEFAULT_SEARCH_TYPE } from "@/src/features/search-bar/lib/commit";
import {
  createFieldRegistry,
  fieldRegistryFromColumns,
  EVENTS_FIELD_REGISTRY,
  withKeyedFieldOptions,
} from "@/src/features/search-bar/lib/fields";
import {
  SearchBarDraftCacheContext,
  useEventsSearchBar,
} from "@/src/features/search-bar/hooks/useEventsSearchBar";
import { SCORES_FIELD_REGISTRY } from "@/src/features/scores/constants/scoresSearchRegistry";
import * as recentSearches from "@/src/features/search-bar/lib/recent-searches";

afterEach(() => vi.restoreAllMocks());

const { capture } = vi.hoisted(() => ({ capture: vi.fn() }));
vi.mock("@/src/features/posthog-analytics/usePostHogClientCapture", () => ({
  usePostHogClientCapture: () => capture,
}));
beforeEach(() => capture.mockClear());

const NEW_FILTERS: FilterState = [
  { type: "string", column: "name", operator: "contains", value: "checkout" },
];

function setup(
  overrides: Partial<Parameters<typeof useEventsSearchBar>[0]> = {},
) {
  const setFilterState = vi.fn();
  const setSearchQuery = vi.fn();
  const setSearchType = vi.fn();
  const { result } = renderHook(() =>
    useEventsSearchBar({
      projectId: "p",
      tableName: "observations",
      enabled: true,
      filterState: [],
      searchQuery: "refund",
      searchType: DEFAULT_SEARCH_TYPE,
      observed: undefined,
      setFilterState,
      setSearchQuery,
      setSearchType,
      ...overrides,
    }),
  );
  return { result, setFilterState, setSearchQuery, setSearchType };
}

function setupSplitEcho() {
  const setSearchQuery = vi.fn();
  return {
    setSearchQuery,
    ...renderHook(
      ({ searchQuery }: { searchQuery: string | null }) => {
        const [filterState, setFilterState] = useState<FilterState>([]);
        return {
          ...useEventsSearchBar({
            projectId: "p",
            tableName: "observations",
            enabled: true,
            filterState,
            searchQuery,
            searchType: DEFAULT_SEARCH_TYPE,
            observed: undefined,
            setFilterState,
            setSearchQuery,
            setSearchType: vi.fn(),
          }),
          navigateToFilters: setFilterState,
        };
      },
      { initialProps: { searchQuery: null as string | null } },
    ),
  };
}

describe("useEventsSearchBar.commit", () => {
  it("keeps real recent searches across facet edits while retaining deliberate submissions", ({
    onTestFinished,
  }) => {
    const projectId = crypto.randomUUID();
    const storageKeys = new Set(Object.keys(localStorage));
    onTestFinished(() => {
      for (const key of Object.keys(localStorage)) {
        if (!storageKeys.has(key)) localStorage.removeItem(key);
      }
    });
    let saved: string[] = [];
    for (let index = 0; ; index++) {
      recentSearches.recordRecentSearch(projectId, `name:=prior-${index}`);
      const next = recentSearches.getRecentSearches(projectId);
      const atCapacity = next.length === saved.length;
      saved = next;
      if (atCapacity) break;
    }
    expect(saved.length).toBeGreaterThan(0);
    const facetEdits = saved.length + 1;
    const lastSelected = `selected-${facetEdits - 1}`;
    const { result } = renderHook(() => {
      const [filters, setFilters] = useState<FilterState>([]);
      return {
        ...useEventsSearchBar({
          projectId,
          tableName: "observations",
          enabled: true,
          filterState: filters,
          searchQuery: null,
          searchType: DEFAULT_SEARCH_TYPE,
          observed: undefined,
          setFilterState: setFilters,
          setSearchQuery: () => {},
          setSearchType: () => {},
        }),
        filters,
      };
    });
    for (let index = 0; index < facetEdits; index++) {
      act(() =>
        result.current.store
          .getState()
          .actions.setDraft(`name:(selected-${index} OR stable OR other)`),
      );
      act(() => result.current.commit("facet"));
    }
    expect(result.current.filters).toEqual([
      {
        type: "stringOptions",
        column: "name",
        operator: "any of",
        value: [lastSelected, "stable", "other"],
      },
    ]);
    expect(recentSearches.getRecentSearches(projectId)).toEqual(saved);
    act(() => result.current.commit("blur"));
    expect(recentSearches.getRecentSearches(projectId)).toEqual(saved);
    expect(
      capture.mock.calls.filter(
        ([event, metadata]) =>
          event === "filters:search_submitted" && metadata.trigger === "facet",
      ),
    ).toHaveLength(facetEdits);
    expect(JSON.stringify(capture.mock.calls)).not.toContain("selected-");

    act(() => result.current.commit("enter"));
    expect(recentSearches.getRecentSearches(projectId)).toEqual([
      `name:(${lastSelected} OR stable OR other)`,
      ...saved.slice(0, -1),
    ]);
    act(() => result.current.store.getState().actions.setDraft("name:changed"));
    act(() => result.current.commit("blur"));
    expect(recentSearches.getRecentSearches(projectId)[0]).toBe("name:changed");
  });

  it("keeps a mixed commit intact while the filter echoes before the search URL", () => {
    const { result, rerender, setSearchQuery } = setupSplitEcho();

    act(() =>
      result.current.store.getState().actions.setDraft("level:ERROR refund"),
    );
    act(() => result.current.commit("enter"));
    expect(result.current.store.getState().draft.trim()).toBe(
      "level:ERROR refund",
    );

    act(() => result.current.commit("blur"));
    expect(setSearchQuery).toHaveBeenLastCalledWith("refund");
    expect(capture).toHaveBeenCalledTimes(1);

    act(() =>
      result.current.store
        .getState()
        .actions.setDraft("level:ERROR refund next"),
    );
    rerender({ searchQuery: "refund" });
    expect(result.current.store.getState().draft).toBe(
      "level:ERROR refund next",
    );

    act(() => result.current.navigateToFilters([]));
    rerender({ searchQuery: null });
    expect(result.current.store.getState().draft).toBe("");
  });

  it("replaces a pending commit when an explicit draft reset matches a partial echo", () => {
    const { result, rerender } = setupSplitEcho();
    act(() =>
      result.current.store.getState().actions.setDraft("level:ERROR refund"),
    );
    act(() => result.current.commit("enter"));
    act(() =>
      result.current.resetDraft({
        filters: [
          {
            type: "stringOptions",
            column: "level",
            operator: "any of",
            value: ["ERROR"],
          },
        ],
        searchQuery: null,
        searchType: DEFAULT_SEARCH_TYPE,
      }),
    );
    rerender({ searchQuery: null });
    expect(result.current.store.getState().draft.trim()).toBe("level:ERROR");
  });

  it.each(["back", "different filters"])(
    "honors external navigation before all commit lanes acknowledge: %s",
    (navigation) => {
      const { result } = setupSplitEcho();
      act(() =>
        result.current.store.getState().actions.setDraft("level:ERROR refund"),
      );
      act(() => result.current.commit("enter"));
      if (navigation === "back") {
        act(() => window.dispatchEvent(new PopStateEvent("popstate")));
        act(() => result.current.navigateToFilters([]));
        expect(result.current.store.getState().draft).toBe("");
      } else {
        act(() => result.current.navigateToFilters(NEW_FILTERS));
        expect(result.current.store.getState().draft.trim()).toBe(
          "name:checkout",
        );
      }
    },
  );

  it.each<{ scope: TracingSearchType[] }>([
    { scope: ["id"] },
    { scope: ["id", "output"] },
    { scope: [] },
  ])(
    "reports the host's actual search scope without changing grammar lowering: $scope",
    ({ scope }) => {
      const { result, setSearchType } = setup({
        analyticsSearchType: scope,
        isV4: false,
      });
      act(() =>
        result.current.store
          .getState()
          .actions.setDraft("sensitive scope phrase"),
      );
      act(() => result.current.commit("enter"));
      expect(capture).toHaveBeenCalledWith(
        "filters:search_submitted",
        expect.objectContaining({ searchType: scope, isV4: false }),
      );
      expect(setSearchType).not.toHaveBeenCalled();
      expect(JSON.stringify(capture.mock.calls)).not.toContain(
        "sensitive scope phrase",
      );
    },
  );
  it("records payload scope intent once without sending the phrase", () => {
    const { result } = setup({ searchQuery: null });
    act(() =>
      result.current.store
        .getState()
        .actions.setDraft('input:"private payload phrase"'),
    );
    act(() => result.current.commit("enter"));
    act(() => result.current.commit("blur"));
    expect(capture).toHaveBeenCalledTimes(1);
    expect(capture).toHaveBeenCalledWith(
      "filters:search_submitted",
      expect.objectContaining({
        searchScopes: ["input"],
        hasFreeText: false,
      }),
    );
    expect(JSON.stringify(capture.mock.calls)).not.toContain(
      "private payload phrase",
    );
  });

  it("commits outside a project without writing project recent searches", () => {
    const recordRecentSearch = vi
      .spyOn(recentSearches, "recordRecentSearch")
      .mockImplementation(() => {});
    const { result, setFilterState } = setup({
      projectId: undefined,
      searchQuery: null,
    });
    act(() => result.current.store.getState().actions.setDraft("level:ERROR"));
    act(() => result.current.commit("enter"));

    expect(setFilterState).toHaveBeenCalledWith([
      {
        column: "level",
        type: "stringOptions",
        operator: "any of",
        value: ["ERROR"],
      },
    ]);
    expect(recordRecentSearch).not.toHaveBeenCalled();
  });

  it("preserves a Scores saved-view filter the bar cannot represent", () => {
    const hiddenFilter: FilterState = [
      {
        column: "evaluatorId",
        type: "stringOptions",
        operator: "any of",
        value: ["legacy-evaluator"],
      },
    ];
    const { result, setFilterState } = setup({
      tableName: "scores",
      registry: SCORES_FIELD_REGISTRY,
      filterState: hiddenFilter,
      searchQuery: null,
    });
    act(() => result.current.store.getState().actions.setDraft("Rouge Score"));
    act(() => {
      result.current.commit("enter");
    });
    expect(setFilterState).toHaveBeenCalledWith([
      {
        column: "name",
        type: "string",
        operator: "contains",
        value: "Rouge Score",
      },
      ...hiddenFilter,
    ]);
  });

  it("keeps a hidden numeric metadata equality the bar cannot write when its key's visible comparison is unchanged", () => {
    const equality: FilterState[number] = {
      column: "metadata",
      type: "numberObject",
      key: "attempt",
      operator: "=",
      value: 1e21,
    };
    const { result, setFilterState } = setup({
      filterState: [
        equality,
        {
          column: "metadata",
          type: "numberObject",
          key: "attempt",
          operator: ">",
          value: 2,
        },
      ],
      searchQuery: null,
    });

    act(() =>
      result.current.store
        .getState()
        .actions.setDraft("metadata.attempt:>2 level:ERROR"),
    );
    act(() => {
      result.current.commit("enter");
    });

    expect(setFilterState).toHaveBeenCalledWith(
      expect.arrayContaining([equality]),
    );
  });

  it("matches skipped filters by field identity across display names and IDs", () => {
    const registry = createFieldRegistry({
      ...fieldRegistryFromColumns(
        [
          {
            id: "metadata",
            name: "Metadata",
            type: "stringObject",
            internal: "internalValue",
          },
          {
            id: "level",
            name: "Level",
            type: "stringOptions",
            internal: "internalValue",
            options: [{ value: "ERROR" }],
          },
        ],
        { id: "observations", metadata: true },
      ),
      numericMetadata: true,
    });
    const equality: FilterState[number] = {
      column: "Metadata",
      type: "numberObject",
      key: "attempt",
      operator: "=",
      value: 1e21,
    };
    const { result, setFilterState } = setup({
      registry,
      searchQuery: null,
      filterState: [equality, { ...equality, operator: ">", value: 2 }],
    });
    act(() =>
      result.current.store
        .getState()
        .actions.setDraft("metadata.attempt:>2 level:ERROR"),
    );
    act(() => result.current.commit("enter"));
    expect(setFilterState).toHaveBeenLastCalledWith(
      expect.arrayContaining([equality]),
    );
    act(() =>
      result.current.store
        .getState()
        .actions.setDraft("metadata.attempt:>4 level:ERROR"),
    );
    act(() => result.current.commit("enter"));
    expect(setFilterState).toHaveBeenLastCalledWith([
      {
        column: "metadata",
        type: "numberObject",
        key: "attempt",
        operator: ">",
        value: 4,
      },
      {
        column: "level",
        type: "stringOptions",
        operator: "any of",
        value: ["ERROR"],
      },
    ]);
  });

  it("fully replaces hidden filters when a query preset is picked", () => {
    const hiddenFilter: FilterState = [
      {
        column: "traceTags",
        type: "arrayOptions",
        operator: "all of",
        value: ["legacy-scope"],
      },
    ];
    const { result, setFilterState } = setup({
      filterState: hiddenFilter,
      searchQuery: null,
    });

    act(() => result.current.store.getState().actions.setDraft("level:ERROR"));
    act(() => result.current.commit("pick", { replaceHidden: true }));

    expect(setFilterState).toHaveBeenCalledWith([
      {
        column: "level",
        type: "stringOptions",
        operator: "any of",
        value: ["ERROR"],
      },
    ]);
  });
});

describe("useEventsSearchBar.applyFilters", () => {
  it("clears the free-text lane so refine actually drops it", () => {
    // The model gets the full bar text (with `refund` rendered inline) as
    // refine context and returns the COMPLETE updated FilterState. Applying it
    // must clear searchQuery, else the dropped free text re-derives back in.
    const { result, setFilterState, setSearchQuery } = setup();
    act(() => result.current.applyFilters(NEW_FILTERS));
    expect(setFilterState).toHaveBeenCalledWith(NEW_FILTERS);
    expect(setSearchQuery).toHaveBeenCalledWith(null);
  });

  it("drops a numeric metadata comparison the AI result leaves out", () => {
    // The bar shows it (`metadata.latency_ms:>200`), so the model saw it in the
    // refine context and chose to remove it.
    const comparison: FilterState[number] = {
      column: "metadata",
      type: "numberObject",
      key: "latency_ms",
      operator: ">",
      value: 200,
    };
    const { result, setFilterState } = setup({
      filterState: [comparison],
      searchQuery: null,
    });
    act(() => result.current.applyFilters(NEW_FILTERS));
    expect(setFilterState).toHaveBeenCalledWith(NEW_FILTERS);
  });

  it("resets a non-default searchType to the default on apply", () => {
    const { result, setSearchType } = setup({ searchType: ["id"] });
    act(() => result.current.applyFilters(NEW_FILTERS));
    expect(setSearchType).toHaveBeenCalledWith(DEFAULT_SEARCH_TYPE);
  });

  it("skips the redundant searchType write when already default", () => {
    const { result, setSearchType } = setup({
      searchType: DEFAULT_SEARCH_TYPE,
    });
    act(() => result.current.applyFilters(NEW_FILTERS));
    expect(setSearchType).not.toHaveBeenCalled();
  });
});

describe("useEventsSearchBar label-only registry updates", () => {
  const baseTopicsRegistry = createFieldRegistry({
    ...EVENTS_FIELD_REGISTRY,
    keyedOptionNamespaces: { topics: "topics" },
  });
  const hydratedTopicsRegistry = withKeyedFieldOptions(
    baseTopicsRegistry,
    "topics",
    {
      Intent: [{ value: "topic-1", displayValue: "Billing questions" }],
    },
  );
  const topicFilter: FilterState = [
    {
      type: "categoryOptions",
      column: "topics",
      key: "Intent",
      operator: "any of",
      value: ["topic-1"],
    },
  ];

  it("upgrades an untouched draft when topic names load, without clobbering an unfinished edit", () => {
    const { result, rerender } = renderHook(
      ({
        registry,
        filterState,
      }: {
        registry: typeof baseTopicsRegistry;
        filterState: FilterState;
      }) =>
        useEventsSearchBar({
          projectId: "p",
          tableName: "observations",
          enabled: true,
          filterState,
          searchQuery: null,
          searchType: DEFAULT_SEARCH_TYPE,
          observed: undefined,
          setFilterState: vi.fn(),
          setSearchQuery: vi.fn(),
          setSearchType: vi.fn(),
          registry,
        }),
      {
        initialProps: {
          registry: baseTopicsRegistry,
          filterState: topicFilter,
        },
      },
    );

    expect(result.current.store.getState().draft).toBe(
      "topics.Intent:topic-1 ",
    );

    // Label-only registry update while draft is untouched upgrades the displayed label.
    rerender({ registry: hydratedTopicsRegistry, filterState: topicFilter });
    expect(result.current.store.getState().draft).toBe(
      'topics.Intent:"Billing questions" ',
    );

    // User begins typing an unfinished query; a subsequent label-only rename must not erase it.
    act(() => {
      result.current.store
        .getState()
        .actions.setDraft('topics.Intent:"Billing questions" level:ERROR');
    });
    const renamedTopicsRegistry = withKeyedFieldOptions(
      baseTopicsRegistry,
      "topics",
      {
        Intent: [{ value: "topic-1", displayValue: "Invoices & billing" }],
      },
    );
    rerender({ registry: renamedTopicsRegistry, filterState: topicFilter });
    expect(result.current.store.getState().draft).toBe(
      'topics.Intent:"Billing questions" level:ERROR',
    );

    // A genuine external filter change still resets the draft.
    rerender({ registry: renamedTopicsRegistry, filterState: NEW_FILTERS });
    expect(result.current.store.getState().draft).toBe("name:checkout ");
  });

  it("reveals stale keyedOptions warnings on committed queries, suppresses them while typing, and reveals again on commit", () => {
    const staleId = "325c74a759b9302d5f2871c95040e983a1aecbe2a38cdd68";
    const initialFilters: FilterState = [
      {
        type: "stringOptions",
        column: "environment",
        operator: "any of",
        value: ["prod"],
      },
      {
        type: "categoryOptions",
        column: "topics",
        key: "Intent",
        operator: "any of",
        value: [staleId],
      },
    ];
    const setFilterState = vi.fn();

    const { result, rerender } = renderHook(
      ({ registry }: { registry: typeof baseTopicsRegistry }) =>
        useEventsSearchBar({
          projectId: "p",
          tableName: "observations",
          enabled: true,
          filterState: initialFilters,
          searchQuery: null,
          searchType: DEFAULT_SEARCH_TYPE,
          observed: undefined,
          setFilterState,
          setSearchQuery: vi.fn(),
          setSearchType: vi.fn(),
          registry,
        }),
      { initialProps: { registry: baseTopicsRegistry } },
    );

    // While keyed options are still loading, no stale-filter warning is emitted.
    expect(result.current.store.getState().draftDiagnostics).toEqual([]);
    expect(result.current.store.getState().warningsRevealed).toBe(true);

    // Once options load without the retired ID, the committed query reveals the warning.
    rerender({ registry: hydratedTopicsRegistry });
    expect(result.current.store.getState().warningsRevealed).toBe(true);
    expect(result.current.store.getState().draftDiagnostics).toEqual([
      expect.objectContaining({
        severity: "warning",
        code: "unknown-keyed-option",
      }),
    ]);

    // Actively typing suppresses warning chrome until commit.
    act(() => {
      result.current.store.getState().actions.setDraft("topics.Intent:Bi");
    });
    expect(result.current.store.getState().warningsRevealed).toBe(false);

    // Committing reveals warnings on the committed query.
    act(() => {
      result.current.commit("enter");
    });
    expect(result.current.store.getState().warningsRevealed).toBe(true);
  });

  it("preserves warningsRevealed across draft-cache remounts of untouched, alias-settled, and resetDraft queries", () => {
    const staleId = "325c74a759b9302d5f2871c95040e983a1aecbe2a38cdd68";
    const staleFilters: FilterState = [
      {
        type: "stringOptions",
        column: "environment",
        operator: "any of",
        value: ["prod"],
      },
      {
        type: "categoryOptions",
        column: "topics",
        key: "Intent",
        operator: "any of",
        value: [staleId],
      },
    ];
    const draftCache = {
      current: null as {
        committedText: string;
        draft: string;
        warningsRevealed: boolean;
      } | null,
      searchIdentity: "observations",
    };
    const wrapper = ({ children }: { children: ReactNode }) => (
      <SearchBarDraftCacheContext.Provider value={draftCache}>
        {children}
      </SearchBarDraftCacheContext.Provider>
    );

    const mount = () =>
      renderHook(
        () =>
          useEventsSearchBar({
            projectId: "p",
            tableName: "observations",
            enabled: true,
            filterState: staleFilters,
            searchQuery: null,
            searchType: DEFAULT_SEARCH_TYPE,
            observed: undefined,
            setFilterState: vi.fn(),
            setSearchQuery: vi.fn(),
            setSearchType: vi.fn(),
            registry: hydratedTopicsRegistry,
          }),
        { wrapper },
      );

    // First mount populates draftCache with the untouched committed query.
    const first = mount();
    expect(first.result.current.store.getState().warningsRevealed).toBe(true);
    first.unmount();

    // Remounting (e.g. mobile search sheet) restores from draftCache without hiding warnings.
    const remounted = mount();
    expect(remounted.result.current.store.getState().warningsRevealed).toBe(
      true,
    );

    // Committing a settled alias (`env:prod` vs canonical `environment:prod`)
    // and remounting must preserve both the typed alias and warningsRevealed.
    act(() => {
      remounted.result.current.store
        .getState()
        .actions.setDraft(`env:prod topics.Intent:${staleId}`);
      remounted.result.current.commit("enter");
    });
    expect(remounted.result.current.store.getState().warningsRevealed).toBe(
      true,
    );
    remounted.unmount();

    const remountedAlias = mount();
    expect(remountedAlias.result.current.store.getState().draft).toBe(
      `env:prod topics.Intent:${staleId}`,
    );
    expect(
      remountedAlias.result.current.store.getState().warningsRevealed,
    ).toBe(true);

    // Applying a saved view via resetDraft also keeps warnings revealed.
    act(() => {
      remountedAlias.result.current.resetDraft({
        filters: staleFilters,
        searchQuery: null,
        searchType: DEFAULT_SEARCH_TYPE,
      });
    });
    expect(
      remountedAlias.result.current.store.getState().warningsRevealed,
    ).toBe(true);

    // Remounting an actively edited draft still suppresses warnings until commit.
    act(() => {
      remountedAlias.result.current.store
        .getState()
        .actions.setDraft("topics.Intent:Bi");
    });
    remountedAlias.unmount();
    const remountedDirty = mount();
    expect(
      remountedDirty.result.current.store.getState().warningsRevealed,
    ).toBe(false);
  });
});
