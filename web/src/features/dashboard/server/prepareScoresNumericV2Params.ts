import { type FilterState } from "@langfuse/shared";
import { extractFromAndToTimestampsFromFilter } from "@langfuse/shared/src/server";
import { mapLegacyUiTableFilterToView } from "../lib/dashboardUiTableToViewMapping";

// Map camelCase legacy column names (used by scoreHistogram component)
// to view-native field names before passing through the general mapper.
const LEGACY_CAMEL_CASE_MAP: Record<string, string> = {
  scoreName: "name",
  scoreSource: "source",
  scoreDataType: "dataType",
};

/**
 * Shared filter preparation for scores-numeric v2 queries.
 * Extracts time boundaries, strips time filters, and maps legacy UI column
 * names to view-native field names.
 */
export function prepareScoresNumericV2Params(filter: FilterState) {
  const [from, to] = extractFromAndToTimestampsFromFilter(filter);
  // Preserve the existing default range. DateTimeFilter now accepts epoch as a
  // lower bound, but widening dashboard queries is a separate behavior change.
  const fromIso = from?.value
    ? new Date(from.value as Date).toISOString()
    : new Date("2000-01-01T00:00:00.000Z").toISOString();
  const toIso = to?.value
    ? new Date(to.value as Date).toISOString()
    : new Date().toISOString();
  const nonTimeFilters = filter.filter(
    (f) => f.column !== "scoreTimestamp" && f.column !== "startTime",
  );
  const normalizedFilters = nonTimeFilters.map((f) => {
    const mapped = LEGACY_CAMEL_CASE_MAP[f.column];
    return mapped ? { ...f, column: mapped } : f;
  });

  const mappedFilters = mapLegacyUiTableFilterToView(
    "scores-numeric",
    normalizedFilters,
  );
  return { fromIso, toIso, mappedFilters };
}
