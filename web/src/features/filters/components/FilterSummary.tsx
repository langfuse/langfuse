import {
  formatSessionPositionInTraceFilterValue,
  type FilterCondition,
  type FilterState,
} from "@langfuse/shared";
import { type ComponentProps } from "react";
import { FilterPill } from "@/src/components/design-system/FilterPill/FilterPill";

function formatValue(filter: FilterCondition) {
  switch (filter.type) {
    case "positionInTrace":
      return formatSessionPositionInTraceFilterValue(filter);
    case "datetime":
      return new Date(filter.value).toLocaleString();
    case "stringOptions":
    case "arrayOptions":
      return filter.value.length > 2
        ? `${filter.value.length} selected`
        : filter.value.join(", ");
    case "number":
    case "numberObject":
      return filter.value;
    case "boolean":
    case "booleanObject":
      return String(filter.value);
    case "null":
      return "";
    case "string":
    case "stringObject":
    case "categoryOptions":
      return `"${filter.value}"`;
  }
}

export function getFilterSummaryTokens(
  filterState: FilterState,
): ComponentProps<typeof FilterPill>[] {
  return filterState.map((filter) => {
    const column =
      filter.type === "stringObject" ||
      filter.type === "numberObject" ||
      filter.type === "booleanObject"
        ? `${filter.column}.${filter.key}`
        : filter.column;
    const value = String(formatValue(filter));
    const numericValue =
      value !== "" && /^-?\d+(\.\d+)?$/.test(String(value).trim());

    return { column, operator: filter.operator, value, numericValue };
  });
}

export function FilterSummary({ filterState }: { filterState: FilterState }) {
  return getFilterSummaryTokens(filterState).map((token, index) => (
    <span key={index} className="inline-block">
      <FilterPill {...token} />
    </span>
  ));
}
