import { useMemo } from "react";
import type { FilterState, TracingSearchType } from "@langfuse/shared";

import { api } from "@/src/utils/api";

const LIST_CURSOR_MAX_LIMIT = 100;

/** Null until loaded, and for a trace with more matches than one page holds. */
export function useTraceMatchingObservationIds({
  projectId,
  traceId,
  filter,
  searchQuery,
  searchType,
  enabled,
}: {
  projectId: string;
  traceId: string | null | undefined;
  filter: FilterState;
  searchQuery: string | null;
  searchType: TracingSearchType[];
  enabled: boolean;
}): ReadonlySet<string> | null {
  const { data } = api.events.listCursor.useQuery(
    {
      projectId,
      filter: [
        ...filter,
        {
          column: "traceId",
          type: "string",
          operator: "=",
          value: traceId ?? "",
        },
      ],
      searchQuery,
      searchType,
      limit: LIST_CURSOR_MAX_LIMIT,
    },
    { enabled: enabled && Boolean(traceId) },
  );
  return useMemo(
    () =>
      data && !data.hasMore
        ? new Set(data.observations.map((observation) => observation.id))
        : null,
    [data],
  );
}
