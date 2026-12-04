import { useState, type ReactNode } from "react";
import { type FilterState } from "@langfuse/shared";
import {
  type ViewDefinition,
  type ViewLink,
  type ViewPage,
} from "@/src/features/views/definition/schema";
import { type Cell } from "@/src/features/views/data/table";
import { type PageParams } from "@/src/features/views/data/template";
import { useViewData } from "@/src/features/views/data/useViewData";
import { ViewRuntimeProvider } from "@/src/features/views/runtime";

/** Owns one page's filters and data, and hands both to its blocks. */
export function ViewPageProvider({
  projectId,
  definition,
  page,
  params,
  timeRange,
  open,
  selectedBlockId,
  children,
}: {
  projectId: string;
  definition: ViewDefinition;
  page: ViewPage;
  params: PageParams;
  timeRange: { from: Date; to: Date };
  open: (link: ViewLink, row?: Record<string, Cell>) => void;
  selectedBlockId?: string | null;
  children: ReactNode;
}) {
  const [overrides, setOverrides] = useState<Record<string, FilterState>>({});
  const filterValues = Object.fromEntries(
    page.tabs.flatMap((tab) =>
      tab.blocks.flatMap((block) =>
        block.kind === "filter"
          ? [[block.id, overrides[block.id] ?? block.defaultFilters ?? []]]
          : [],
      ),
    ),
  );
  const setFilterValue = (id: string, filters: FilterState) =>
    setOverrides((current) => ({ ...current, [id]: filters }));
  const nodes = useViewData(page, {
    projectId,
    params,
    from: timeRange.from,
    to: timeRange.to,
    filterValues,
  });
  return (
    <ViewRuntimeProvider
      value={{
        projectId,
        definition,
        page,
        params,
        nodes,
        timeRange,
        filterValues,
        setFilterValue,
        open,
        selectedBlockId,
      }}
    >
      {children}
    </ViewRuntimeProvider>
  );
}
