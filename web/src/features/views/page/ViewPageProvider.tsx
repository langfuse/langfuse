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
  const [pageFilters, setPageFilters] = useState<FilterState>([]);
  const nodes = useViewData(page, {
    projectId,
    params,
    from: timeRange.from,
    to: timeRange.to,
    pageFilters,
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
        pageFilters,
        setPageFilters,
        open,
        selectedBlockId,
      }}
    >
      {children}
    </ViewRuntimeProvider>
  );
}
