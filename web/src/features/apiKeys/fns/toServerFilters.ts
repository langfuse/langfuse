import { type FilterState } from "@langfuse/shared";

/** toServerFilters swaps each masked secret key in a key filter for the public key it was resolved to */
export function toServerFilters(
  filters: FilterState,
  publicKeys: ReadonlyMap<string, string>,
): FilterState {
  return filters.map((filter) => {
    if (filter.column !== "key") return filter;
    if (filter.type === "string") {
      return { ...filter, value: publicKeys.get(filter.value) ?? filter.value };
    }
    if (filter.type === "stringOptions") {
      return {
        ...filter,
        value: filter.value.map((key) => publicKeys.get(key) ?? key),
      };
    }
    return filter;
  });
}
