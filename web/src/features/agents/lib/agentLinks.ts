import {
  TIME_RANGES,
  encodeFiltersGeneric,
  type AgentScope,
  type FilterState,
  type TracingSearchType,
} from "@langfuse/shared";
import {
  rangeFromString,
  rangeToString,
  toAbsoluteTimeRange,
  type AbsoluteTimeRange,
} from "@/src/utils/date-range-utils";

export const MAX_AGENT_NAME_QUERY_LENGTH = 1800;

export function agentHref(
  projectId: string,
  name: string,
  range: AbsoluteTimeRange,
) {
  const params = new URLSearchParams({
    agent: name,
    dateRange: rangeToString(range),
  });
  return "/project/" + projectId + "/agents?" + params.toString();
}

/** The page's period when it holds `startTime`, else an hour either side of it. */
export function agentObservationPeriod(
  value: unknown,
  startTime: Date,
): string {
  if (typeof value === "string") {
    const parsed = rangeFromString(
      value,
      Object.keys(TIME_RANGES),
      "last7Days",
    );
    const valid =
      rangeToString(parsed) === value ||
      ("range" in parsed && parsed.range === value);
    const range = valid ? toAbsoluteTimeRange(parsed) : undefined;
    if (range && range.from <= startTime && range.to >= startTime)
      return rangeToString(range);
  }
  return rangeToString({
    from: new Date(startTime.getTime() - 3_600_000),
    to: new Date(startTime.getTime() + 3_600_000),
  });
}

/** Preserve the visible native Agent filter when opening its source records. */
export function withAgentFilter(href: string, scope: AgentScope | undefined) {
  if (!scope) return href;
  const url = new URL(href, "https://local.invalid");
  if (url.origin !== "https://local.invalid") return href;
  if (scope.name) url.searchParams.set("agent", scope.name);
  else url.searchParams.delete("agent");
  if (scope.requireRun === true) url.searchParams.set("isAgentRun", "true");
  else url.searchParams.delete("isAgentRun");
  return url.pathname + url.search + url.hash;
}

/** The Tracing table for one agent's rows in a period, with any extra filters applied. */
export function agentRowsHref(
  projectId: string,
  scope: AgentScope,
  range: AbsoluteTimeRange,
  filters: FilterState = [],
  search?: { searchQuery: string | null; searchType: TracingSearchType[] },
) {
  const params = new URLSearchParams({ dateRange: rangeToString(range) });
  if (search?.searchQuery) {
    params.set("search", search.searchQuery);
    for (const type of search.searchType) params.append("searchType", type);
  }
  // An explicit empty filter takes precedence over the saved Tracing sidebar.
  params.set("filter", encodeFiltersGeneric(filters));
  params.set("showAllEnvironments", "true");
  return withAgentFilter(
    "/project/" + projectId + "/traces?" + params.toString(),
    scope,
  );
}
