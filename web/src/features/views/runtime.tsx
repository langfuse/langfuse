import { createContext, use } from "react";
import { type FilterState } from "@langfuse/shared";
import {
  type ViewDefinition,
  type ViewLink,
  type ViewPage,
} from "@/src/features/views/definition/schema";
import { type DataNodeState } from "@/src/features/views/data/useViewData";
import { type Cell } from "@/src/features/views/data/table";
import { type PageParams } from "@/src/features/views/data/template";

export type ViewRuntime = {
  projectId: string;
  definition: ViewDefinition;
  page: ViewPage;
  params: PageParams;
  nodes: Map<string, DataNodeState>;
  timeRange: { from: Date; to: Date };
  filterValues: Record<string, FilterState>;
  setFilterValue: (id: string, filters: FilterState) => void;
  /** Follows a block link with the clicked row. */
  open: (link: ViewLink, row?: Record<string, Cell>) => void;
  /** Present while editing: the block the inspector shows. */
  selectedBlockId?: string | null;
};

const ViewRuntimeContext = createContext<ViewRuntime | null>(null);

export const ViewRuntimeProvider = ViewRuntimeContext;

export function useViewRuntime(): ViewRuntime {
  const runtime = use(ViewRuntimeContext);
  if (!runtime) throw new Error("useViewRuntime needs a ViewRuntimeProvider");
  return runtime;
}
