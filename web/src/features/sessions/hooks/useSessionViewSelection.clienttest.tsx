import { act, renderHook } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import {
  decodeFiltersGeneric,
  encodeFiltersGeneric,
  SessionViewInputSchema,
  sessionTraceFilterSchema,
  TableViewPresetTableName,
} from "@langfuse/shared";
import { useSessionViewSelection } from "./useSessionViewSelection";
import { type RouterOutputs } from "@/src/utils/api";

const mocks = vi.hoisted(() => ({
  query: {} as Record<string, string>,
  setQuery: vi.fn(),
  pinnedIds: ["messages", "saved"],
  viewExists: true,
  router: { asPath: "/project/project/sessions/session" },
  cachedViews: undefined as RouterOutputs["sessionViews"]["list"] | undefined,
  legacyView: undefined as
    | RouterOutputs["TableViewPresets"]["getById"]
    | undefined,
  canReadPresets: true,
  legacyPending: false,
  legacyQueryEnabled: false,
}));

vi.mock("next-auth/react", () => ({
  useSession: () => ({
    status: "authenticated",
    data: { user: { id: "user" } },
  }),
}));
vi.mock("next/router", () => ({ useRouter: () => mocks.router }));
vi.mock("@/src/features/rbac/utils/checkProjectAccess", () => ({
  useHasProjectAccess: () => mocks.canReadPresets,
}));
vi.mock("use-query-params", () => ({
  StringParam: {},
  useQueryParams: () => [mocks.query, mocks.setQuery],
}));
vi.mock("@/src/components/useSessionStorage", async () => {
  const { useState } = await import("react");
  return {
    default: function useSessionStorage() {
      return useState({});
    },
  };
});
const view = {
  id: "saved",
  projectId: "project",
  name: "Saved view",
  ownership: "PROJECT" as const,
  createdBy: "user",
  createdByUser: null,
  createdAt: new Date("2026-01-01"),
  updatedAt: new Date("2026-01-01"),
  isPinnedByDefaultForProject: false,
  canEdit: true,
  filters: [],
  viewMode: "list" as const,
  unmatchedTraces: "hide" as const,
};
vi.mock("@/src/utils/api", () => ({
  api: {
    useUtils: () => ({
      sessionViews: {
        list: {
          setData: (
            _input: { projectId: string },
            update: (
              current: RouterOutputs["sessionViews"]["list"] | undefined,
            ) => RouterOutputs["sessionViews"]["list"] | undefined,
          ) => {
            mocks.cachedViews = update(mocks.cachedViews ?? [view]);
          },
        },
      },
    }),
    sessionViews: {
      list: {
        useQuery: () => ({
          data: mocks.viewExists ? (mocks.cachedViews ?? [view]) : [],
          isSuccess: true,
        }),
      },
      preferences: {
        useQuery: () => ({
          data: { pinnedViewIds: mocks.pinnedIds },
          isSuccess: true,
        }),
      },
    },
    TableViewPresets: {
      getById: {
        useQuery: (_input: unknown, options: { enabled: boolean }) => {
          mocks.legacyQueryEnabled = options.enabled;
          return {
            data: mocks.legacyView,
            isLoading: mocks.legacyPending,
          };
        },
      },
    },
  },
}));

beforeEach(() => {
  sessionStorage.clear();
  window.history.replaceState(null, "");
  mocks.router.asPath = "/project/project/sessions/session";
  mocks.query = {};
  mocks.pinnedIds = ["messages", "saved"];
  mocks.viewExists = true;
  mocks.cachedViews = undefined;
  mocks.legacyView = undefined;
  mocks.canReadPresets = true;
  mocks.legacyPending = false;
  mocks.legacyQueryEnabled = false;
  mocks.setQuery.mockClear();
});

const setup = () =>
  renderHook(() =>
    useSessionViewSelection({
      projectId: "project",
      sessionId: "session",
      enabled: true,
    }),
  );

it("keeps a duplicated view selected before the list refetch completes", () => {
  const { result, rerender } = setup();
  act(() => result.current.selectSaved({ ...view, id: "duplicate" }));
  expect(result.current.selectedId).toBe("duplicate");
  expect(result.current.isLoading).toBe(false);
  mocks.query = { sessionView: "list", tracesWithoutMatches: "hide" };
  rerender();
  expect(result.current.selectedId).toBe("duplicate");
  expect(result.current.configuration.viewMode).toBe("list");
});

it("keeps an edited view selected when its new URL settings arrive", () => {
  const { result, rerender } = setup();
  act(() => result.current.select("saved"));
  mocks.query = { sessionView: "list", tracesWithoutMatches: "hide" };
  rerender();
  act(() =>
    result.current.selectSaved({
      ...view,
      viewMode: "conversational",
      unmatchedTraces: "show",
    }),
  );
  expect(result.current.configuration.viewMode).toBe("conversational");
  mocks.query = {};
  rerender();
  expect(result.current.selectedId).toBe("saved");
  expect(result.current.configuration.viewMode).toBe("conversational");
  expect(result.current.configuration.unmatchedTraces).toBe("show");
  expect(result.current.draft).toBeNull();
});

it.each(["messages", ""])(
  "switches away from an unpinned active view to %s without creating a draft",
  (nextId) => {
    const { result, rerender } = setup();
    act(() => result.current.select("saved"));
    expect(result.current.configuration.viewMode).toBe("list");
    act(() => result.current.select(nextId));
    mocks.pinnedIds = nextId ? [nextId] : [];
    rerender();
    expect(result.current.selectedId).toBe(nextId);
    expect(result.current.draft).toBeNull();
    expect(result.current.configuration.filters).toEqual([]);
  },
);

it("does not change selection when an inactive view is unpinned", () => {
  const { result, rerender } = setup();
  mocks.pinnedIds = ["messages"];
  rerender();
  expect(result.current.selectedId).toBe("messages");
  expect(result.current.draft).toBeNull();
});

it("retains only an explicitly created draft when switching tabs", () => {
  const { result } = setup();
  act(() => result.current.customize(view));
  act(() => result.current.select("messages"));
  expect(result.current.draft).toEqual(view);
  act(() => result.current.select("unsaved"));
  expect(result.current.selectedId).toBe("unsaved");
  expect(result.current.configuration).toEqual(view);
});

it("saving clears the draft even while URL state is stale", () => {
  const { result, rerender } = setup();
  act(() => result.current.customize(view));
  act(() => result.current.saveDraft(view));
  rerender();
  expect(result.current.selectedId).toBe("saved");
  expect(result.current.draft).toBeNull();
});

it("keeps a newer draft when an earlier save completes", () => {
  const { result } = setup();
  act(() => result.current.customize(view));
  const submittedDraft = result.current.draft;
  const completeSave = result.current.saveDraft;
  const newerDraft = { ...view, viewMode: "conversational" as const };
  act(() => result.current.customize(newerDraft));
  mocks.setQuery.mockClear();
  act(() => completeSave(view, submittedDraft));
  expect(result.current.selectedId).toBe("unsaved");
  expect(result.current.draft).toEqual(newerDraft);
  expect(mocks.setQuery).not.toHaveBeenCalled();
});

it("restores a matching saved view from shared-link configuration only once", () => {
  mocks.query = { sessionView: "list", tracesWithoutMatches: "hide" };
  const { result, rerender } = setup();
  expect(result.current.selectedId).toBe("saved");
  act(() => result.current.select("messages"));
  rerender();
  expect(result.current.selectedId).toBe("messages");
  expect(result.current.draft).toBeNull();
});

it("shows the empty state when no views are pinned", () => {
  mocks.pinnedIds = [];
  const { result } = setup();
  expect(result.current.selectedId).toBe("");
  expect(result.current.draft).toBeNull();
});

it("restores a custom session view from a unified trace link", () => {
  mocks.router.asPath =
    "/project/project/traces/trace?aggregation=session&sessionView=list&tracesWithoutMatches=hide";
  mocks.query = {
    aggregation: "session",
    sessionView: "list",
    tracesWithoutMatches: "hide",
  };
  const { result, rerender } = setup();

  expect(result.current.selectedId).toBe("saved");
  expect(result.current.configuration.viewMode).toBe("list");
  expect(result.current.configuration.unmatchedTraces).toBe("hide");

  act(() => result.current.select("messages"));
  mocks.query = { aggregation: "session" };
  rerender();

  expect(result.current.selectedId).toBe("messages");
  expect(result.current.configuration.viewMode).toBe("conversational");
});

it("opens a legacy session filter link in list mode and clears it on selection", () => {
  const filters = [
    { column: "name", type: "string", operator: "=", value: "checkout" },
  ] as const;
  mocks.query = { filter: encodeFiltersGeneric([...filters]) };
  const { result } = setup();
  expect(result.current.configuration).toEqual({
    filters,
    viewMode: "list",
    unmatchedTraces: "show",
  });
  expect(result.current.legacyFilterUnsupported).toBe(false);
  act(() => result.current.select("messages"));
  expect(mocks.setQuery).toHaveBeenLastCalledWith(
    expect.objectContaining({ filter: undefined }),
  );
});

it("prefers modern URL state over a legacy filter", () => {
  mocks.query = {
    filter: encodeFiltersGeneric([
      { column: "name", type: "string", operator: "=", value: "old" },
    ]),
    sessionView: "list",
  };
  const { result } = setup();
  expect(result.current.configuration.filters).toEqual([]);
  expect(result.current.configuration.viewMode).toBe("list");
});

it("does not interpret trace page filters as legacy session filters", () => {
  mocks.router.asPath = "/project/project/traces/trace?aggregation=session";
  mocks.query = {
    filter: encodeFiltersGeneric([
      { column: "name", type: "string", operator: "=", value: "trace" },
    ]),
  };
  const { result } = setup();
  expect(result.current.configuration.filters).toEqual([]);
  act(() => result.current.select("messages"));
  expect(mocks.setQuery.mock.lastCall?.[0]).not.toHaveProperty("filter");
});

it("reports unknown legacy filters instead of silently showing all data", () => {
  mocks.query = {
    filter: encodeFiltersGeneric([
      { column: "notAColumn", type: "boolean", operator: "=", value: true },
    ]),
  };
  const { result } = setup();
  expect(result.current.legacyFilterUnsupported).toBe(true);
});

it("restores legacy-only filters from a bookmarked link", () => {
  const filters = [
    { column: "hasInput", type: "boolean", operator: "=", value: true },
    {
      column: "positionInTrace",
      type: "positionInTrace",
      operator: "=",
      key: "first",
    },
  ] as const;
  mocks.query = { filter: encodeFiltersGeneric([...filters]) };
  const { result } = setup();
  expect(result.current.configuration.filters).toEqual(filters);
  expect(result.current.configuration.viewMode).toBe("list");
  expect(result.current.legacyFilterUnsupported).toBe(false);
  expect(mocks.setQuery).not.toHaveBeenCalled();
});

it("persists legacy preset filters and restores them in an embedded trace workspace", () => {
  mocks.router.asPath = "/project/project/traces/trace?aggregation=session";
  const filters = [
    { column: "hasInput", type: "boolean", operator: "=", value: true },
  ] as const;
  const { result, rerender } = setup();
  act(() => result.current.selectLegacy([...filters]));
  const url = mocks.setQuery.mock.lastCall?.[0];
  expect(url.legacySessionFilter).toBe(encodeFiltersGeneric([...filters]));
  expect(url.traceFilter).toBeUndefined();
  expect(url).not.toHaveProperty("filter");
  mocks.query = { legacySessionFilter: url.legacySessionFilter };
  rerender();
  expect(result.current.configuration.filters).toEqual(filters);
  expect(result.current.configuration.viewMode).toBe("list");
});

it("restores legacy system presets and keeps Back navigation working", () => {
  mocks.query = { viewId: "__langfuse_first_generation__" };
  const { result, rerender } = setup();
  expect(result.current.legacyFilterUnsupported).toBe(false);
  expect(result.current.configuration.filters).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ column: "positionInTrace", key: "first" }),
    ]),
  );
  mocks.query = { sessionView: "list" };
  rerender();
  expect(result.current.configuration.filters).toEqual([]);
  mocks.query = { viewId: "__langfuse_first_generation__" };
  rerender();
  expect(result.current.configuration.filters).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ column: "positionInTrace", key: "first" }),
    ]),
  );
});

it("restores the old project filter on bare session links until cleared", () => {
  const filters = [
    { column: "name", type: "string", operator: "=", value: "checkout" },
  ] as const;
  sessionStorage.setItem(
    "session-events-filter-query-project",
    JSON.stringify({
      contextId: "project",
      query: encodeFiltersGeneric([...filters]),
    }),
  );
  const { result, unmount } = setup();
  expect(result.current.configuration).toMatchObject({
    filters,
    viewMode: "list",
  });
  unmount();

  mocks.router.asPath = "/project/project/sessions/next";
  const next = setup();
  expect(next.result.current.configuration.filters).toEqual(filters);
  act(() => next.result.current.select("messages"));
  next.unmount();
  expect(setup().result.current.configuration.filters).toEqual([]);
});

it("restores a linked legacy saved view after it loads", () => {
  mocks.query = { viewId: "old" };
  mocks.legacyPending = true;
  const { result, rerender } = setup();
  expect(result.current.isLoading).toBe(true);
  mocks.legacyPending = false;
  mocks.legacyView = {
    id: "old",
    projectId: "project",
    name: "Old view",
    tableName: TableViewPresetTableName.SessionDetail,
    filters: [{ column: "name", type: "string", operator: "=", value: "old" }],
    createdAt: new Date(),
    updatedAt: new Date(),
    createdBy: "user",
    columnOrder: [],
    columnVisibility: {},
    searchQuery: null,
    orderBy: null,
  };
  rerender();
  expect(result.current.configuration).toEqual({
    filters: mocks.legacyView.filters,
    viewMode: "list",
    unmatchedTraces: "show",
  });
  expect(result.current.legacyFilterUnsupported).toBe(false);
  act(() => result.current.select("messages"));
  expect(mocks.setQuery).toHaveBeenLastCalledWith(
    expect.objectContaining({ viewId: undefined }),
  );
});

it("does not apply a saved preset without read access", () => {
  mocks.query = { viewId: "old" };
  mocks.canReadPresets = false;
  const { result } = setup();
  expect(result.current.legacyFilterUnsupported).toBe(true);
  expect(mocks.legacyQueryEnabled).toBe(false);
  expect(mocks.setQuery).not.toHaveBeenCalled();
});

it("rejects a saved view from another table", () => {
  mocks.query = { viewId: "old" };
  mocks.legacyView = {
    id: "old",
    projectId: "project",
    name: "Other table",
    tableName: TableViewPresetTableName.Traces,
    filters: [],
    createdAt: new Date(),
    updatedAt: new Date(),
    createdBy: "user",
    columnOrder: [],
    columnVisibility: {},
    searchQuery: null,
    orderBy: null,
  };
  const { result } = setup();
  expect(result.current.legacyFilterUnsupported).toBe(true);
  expect(mocks.setQuery).not.toHaveBeenCalled();
});

it.each([true, false])(
  "recovers after the selected view is deleted (Messages pinned: %s)",
  (messagesPinned) => {
    const { result, rerender } = setup();
    act(() => result.current.select("saved"));
    mocks.pinnedIds = messagesPinned ? ["messages"] : [];
    mocks.viewExists = false;
    rerender();
    expect(result.current.isLoading).toBe(false);
    expect(result.current.selectedId).toBe(messagesPinned ? "messages" : "");
    expect(result.current.configuration.viewMode).toBe("conversational");
  },
);

it("restores selection and configuration on Back and Forward", () => {
  const { result, rerender } = setup();
  act(() => result.current.select("saved"));
  mocks.query = { sessionView: "list", tracesWithoutMatches: "hide" };
  rerender();
  expect(result.current.selectedId).toBe("saved");

  act(() => result.current.select("messages"));
  mocks.query = {};
  rerender();
  expect(result.current.selectedId).toBe("messages");

  mocks.query = { sessionView: "list", tracesWithoutMatches: "hide" };
  rerender();
  expect(result.current.selectedId).toBe("saved");
  expect(result.current.configuration.viewMode).toBe("list");
  expect(result.current.configuration.unmatchedTraces).toBe("hide");

  mocks.query = {};
  rerender();
  expect(result.current.selectedId).toBe("messages");
  expect(result.current.configuration.viewMode).toBe("conversational");
  expect(result.current.configuration.unmatchedTraces).toBe("show");
});

it("restores Messages on Back across sessions without applying the later session's remembered view", () => {
  window.history.replaceState({ key: "session-a" }, "");
  mocks.router.asPath = "/project/project/sessions/a";
  const { result, rerender } = renderHook(
    ({ sessionId }) =>
      useSessionViewSelection({
        projectId: "project",
        sessionId,
        enabled: true,
      }),
    { initialProps: { sessionId: "a" } },
  );
  window.history.replaceState({ key: "session-b" }, "");
  mocks.router.asPath = "/project/project/sessions/b";
  rerender({ sessionId: "b" });
  act(() => result.current.select("saved"));
  expect(result.current.selectedId).toBe("saved");

  window.history.replaceState({ key: "session-a" }, "");
  mocks.router.asPath = "/project/project/sessions/a";
  mocks.setQuery.mockClear();
  rerender({ sessionId: "a" });
  expect(result.current.selectedId).toBe("messages");
  expect(mocks.setQuery).not.toHaveBeenCalled();
});

it("restores an unpinned shared-link view as a draft on navigation", () => {
  const { result, rerender } = setup();
  mocks.pinnedIds = ["messages"];
  mocks.query = { sessionView: "list", tracesWithoutMatches: "hide" };
  rerender();
  expect(result.current.selectedId).toBe("unsaved");
  expect(result.current.configuration.viewMode).toBe("list");
});

it.each(["any of", "none of"] as const)(
  "creates a saveable name-shortcut draft (%s) that survives URL restoration",
  (operator) => {
    const { result } = setup();
    act(() => result.current.select("saved"));
    act(() => result.current.filterObservationByName("generation", operator));
    expect(result.current.selectedId).toBe("unsaved");
    const configuration = result.current.configuration;
    expect(
      SessionViewInputSchema.safeParse({
        projectId: "project",
        name: "Filtered view",
        ...configuration,
      }).success,
    ).toBe(true);
    const url = mocks.setQuery.mock.lastCall?.[0];
    expect(
      sessionTraceFilterSchema.parse(decodeFiltersGeneric(url.traceFilter)),
    ).toEqual(configuration.filters);
    act(() => result.current.select("messages"));
    act(() => result.current.select("unsaved"));
    expect(result.current.configuration).toEqual(configuration);
  },
);
