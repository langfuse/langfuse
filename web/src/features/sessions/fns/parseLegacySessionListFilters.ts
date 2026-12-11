import {
  decodeFiltersGeneric,
  eventsTableCols,
  normalizeLegacySessionPositionInTraceFilters,
  sessionTraceFilterSchema,
  singleFilterList,
  type ColumnDefinition,
} from "@langfuse/shared";
import { normalizeFilterColumnNames } from "@/src/features/filters/lib/filter-transform";

const legacyColumns: ColumnDefinition[] = [
  ...eventsTableCols,
  {
    name: "Position in Trace",
    id: "positionInTrace",
    type: "positionInTrace",
    internal: "positionInTrace",
  },
];
const legacyColumnIds = new Set(legacyColumns.map(({ id }) => id));

export function parseLegacySessionListFilters(input: unknown) {
  try {
    const decoded =
      typeof input === "string" ? decodeFiltersGeneric(input) : input;
    const parsed = singleFilterList.safeParse(decoded);
    if (!parsed.success) return null;
    if (typeof input === "string" && input.trim() && parsed.data.length === 0)
      return null;

    const filters = normalizeLegacySessionPositionInTraceFilters(
      normalizeFilterColumnNames(parsed.data, legacyColumns),
    );
    const modern = sessionTraceFilterSchema.safeParse(filters);
    if (modern.success) return modern.data;

    return filters.every(({ column }) => legacyColumnIds.has(column))
      ? filters
      : null;
  } catch {
    return null;
  }
}
