import { filterOperators, FTS_MATCH_OPERATOR } from "../../interfaces/filters";
import {
  hasFtsSearchToken,
  shouldUseFtsTokenPrefilter,
} from "../utils/searchText";

export const NGRAM_ACCELERATED_METADATA_OPERATORS = new Set<
  (typeof filterOperators)["stringObject"][number]
>(["contains", "starts with", "ends with"]);

/**
 * Whether a metadata string filter on events_full emits a conjunct that an
 * events_full skip index can prune on: the ngram conjunct for substring
 * operators, or the text-index token conjunct for `=` / `matches`. Negations,
 * token-less values and Thai/CJK `matches` values cannot skip granules.
 */
export const metadataFilterCanPruneEventsFull = (
  operator: string,
  value: string,
): boolean => {
  if (
    NGRAM_ACCELERATED_METADATA_OPERATORS.has(
      operator as (typeof filterOperators)["stringObject"][number],
    )
  ) {
    return value.length > 0;
  }
  if (operator === "=") {
    return hasFtsSearchToken(value);
  }
  if (operator === FTS_MATCH_OPERATOR) {
    return shouldUseFtsTokenPrefilter(value);
  }
  return false;
};
