import { render } from "@testing-library/react";
import { encodeFiltersGeneric, type FilterState } from "@langfuse/shared";
import type { PropsWithChildren } from "react";
import { QueryParamProvider } from "use-query-params";
import { WindowHistoryAdapter } from "use-query-params/adapters/window";

import { api } from "@/src/utils/api";
import { promptFilterConfig } from "@/src/features/filters/config/prompts-config";
import {
  buildSidebarFilterQueryStorageKey,
  writePersistedSidebarFilterQuery,
} from "@/src/features/filters/lib/persistedSidebarFilterQuery";
import { PromptTable } from "./PromptTable";

const PROJECT_ID = "project-1";

vi.mock("next/router", () => ({
  useRouter: () => ({ query: { projectId: PROJECT_ID }, isReady: true }),
}));
vi.mock("@/src/utils/api", () => {
  const idle = () => ({ data: undefined, isPending: false, isSuccess: false });
  return {
    api: {
      prompts: {
        all: { useQuery: vi.fn(idle) },
        metrics: { useQuery: idle },
        filterOptions: { useQuery: idle },
      },
    },
  };
});
vi.mock(
  "@/src/components/table/table-view-presets/hooks/useTableViewManager",
  () => ({
    useTableViewManager: () => ({
      isLoading: false,
      handleUserStateChange: vi.fn(),
      filterEditorResetKey: 0,
    }),
  }),
);
vi.mock("@/src/features/navigate-detail-pages/DetailPageListsProvider", () => ({
  useDetailPageLists: () => ({ setDetailPageList: vi.fn() }),
}));
vi.mock("@/src/components/table/data-table-controls", () => ({
  DataTableControlsProvider: ({ children }: PropsWithChildren) => children,
  DataTableControls: () => null,
}));
vi.mock("@/src/components/table/resizable-filter-layout", () => ({
  SearchableTableFilterLayout: () => null,
}));

const TAG_FILTER: FilterState = [
  {
    column: "tags",
    type: "arrayOptions",
    operator: "any of",
    value: ["production"],
  },
];

describe("PromptTable", () => {
  beforeEach(() => {
    sessionStorage.clear();
    window.history.replaceState(null, "", "/");
  });

  it("queries prompts with the filter restored from session storage when the URL has none", () => {
    writePersistedSidebarFilterQuery({
      storageKey: buildSidebarFilterQueryStorageKey({
        tableName: promptFilterConfig.tableName,
        contextId: PROJECT_ID,
      }),
      contextId: PROJECT_ID,
      query: encodeFiltersGeneric(TAG_FILTER),
    });

    render(
      <QueryParamProvider adapter={WindowHistoryAdapter}>
        <PromptTable />
      </QueryParamProvider>,
    );

    const useAllPrompts = vi.mocked(api.prompts.all.useQuery);
    expect(useAllPrompts).toHaveBeenCalled();
    for (const [input] of useAllPrompts.mock.calls) {
      expect(input).toMatchObject({ filter: TAG_FILTER });
    }
  });
});
