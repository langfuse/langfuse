import {
  encodeFiltersGeneric,
  type FilterState,
  MAX_URL_FILTER_QUERY_LENGTH,
} from "@langfuse/shared";
import { TOPICS_MAX_TIME_RANGE_MS } from "@langfuse/shared/topics";
import { type RouterInputs, type RouterOutputs } from "@/src/utils/api";
import { rangeToString } from "@/src/utils/date-range-utils";

export type Facet = RouterOutputs["topics"]["currentResults"]["facets"][number];
export type FacetRow = RouterOutputs["topics"]["traces"]["rows"][number];
export type FacetTopic = Facet["topics"][number];
export type TopicTraceQuery = Omit<
  RouterInputs["topics"]["traces"],
  "projectId" | "facetId" | "cursor"
>;
/** A server-paged trace list; `hasMore` stays true while the scan can continue. */
export type TopicTracesResult = {
  rows: FacetRow[];
  isLoading: boolean;
  isLoadingMore: boolean;
  error: string | null;
  hasMore: boolean;
  loadMore: () => void;
};
/** Injected so views stay presentational; `useFacetTopicTraces` is the app implementation. */
export type UseTopicTraces = (
  query: TopicTraceQuery | null,
) => TopicTracesResult;

/** A selected trace outside the loaded pages is fetched by id and pinned on top while it matches the query. */
export function useTracesWithSelection(
  useTraces: UseTopicTraces,
  query: TopicTraceQuery | null,
  selectedTraceId: string | null,
): TopicTracesResult {
  const traces = useTraces(query);
  const selectedLoaded = traces.rows.some(
    (row) => row.traceId === selectedTraceId,
  );
  // An exact trace ID search already decides which trace is listed.
  const pinned = useTraces(
    query && selectedTraceId && !selectedLoaded && !query.traceId
      ? { ...query, traceId: selectedTraceId }
      : null,
  );
  return pinned.rows.length > 0
    ? { ...traces, rows: [...pinned.rows, ...traces.rows] }
    : traces;
}

/** Map topics first, then topics only seen in assignments. Index order drives topic colors in every view. */
export function orderedFacetTopics<T extends { id: string }>(facet: {
  topics: readonly T[];
  map: { topics: readonly T[] } | null;
}): readonly T[] {
  if (!facet.map) return facet.topics;
  const mapped = facet.map.topics;
  return [
    ...mapped,
    ...facet.topics.filter(
      (topic) => !mapped.some((item) => item.id === topic.id),
    ),
  ];
}

export type TopicTracingTarget = { facet: Facet; filters: FilterState };

const ROOT_OBSERVATION_FILTER = {
  column: "isRootObservation",
  type: "boolean",
  operator: "=",
  value: true,
} as const satisfies FilterState[number];

/**
 * Tracing link for the listed traces: their topic filters over the map's window,
 * scoped to root observations by default.
 * Null when there is no filter for them, on the legacy read path, or when the URL would be too long.
 */
export function topicTracesHref(
  projectId: string,
  isV4: boolean,
  target?: TopicTracingTarget,
) {
  if (!target || !isV4) return null;
  // The tracing topic filter rejects windows longer than the Topics maximum.
  const { to } = target.facet.window;
  const from = Math.max(
    target.facet.window.from.getTime(),
    to.getTime() - TOPICS_MAX_TIME_RANGE_MS + 1,
  );
  const filters: FilterState = target.filters.some(
    (entry) => entry.column === ROOT_OBSERVATION_FILTER.column,
  )
    ? target.filters
    : [...target.filters, ROOT_OBSERVATION_FILTER];
  const filter = encodeFiltersGeneric(filters);
  if (filter.length > MAX_URL_FILTER_QUERY_LENGTH) return null;
  return tracingHref(projectId, filter, { from: new Date(from), to });
}

function tracingHref(
  projectId: string,
  filter: string,
  range: { from: Date; to: Date },
) {
  return `/project/${projectId}/traces?filter=${encodeURIComponent(filter)}&dateRange=${encodeURIComponent(rangeToString(range))}`;
}
