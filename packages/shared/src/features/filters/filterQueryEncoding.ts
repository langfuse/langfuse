import { type FilterState } from "../../types";
import {
  coerceLegacyEmptyMetadataFilters,
  singleFilter,
} from "../../interfaces/filters";
import { type SingleValueOption } from "../../tableDefinitions/types";
import { normalizeLegacySessionPositionInTraceKey } from "./sessionPositionInTrace";

const encodeDelimitedArray = (values: string[], delimiter: string): string =>
  values.join(delimiter);

const decodeDelimitedArray = (
  value: string,
  delimiter: string,
): string[] | undefined => {
  if (value === "") {
    return [];
  }

  return value.split(delimiter);
};

// Escape pipe characters in values to avoid conflicts with the delimiter
// Uses backslash escaping: | → \|, and \ → \\
export function escapePipeInValue(value: string): string {
  return value.replace(/\\/g, "\\\\").replace(/\|/g, "\\|");
}

export function unescapePipeInValue(value: string): string {
  return value.replace(/\\\|/g, "|").replace(/\\\\/g, "\\");
}

// Split on unescaped pipe characters only (pipes not preceded by backslash)
export function splitOnUnescapedPipe(str: string): string[] {
  const result: string[] = [];
  let current = "";
  let i = 0;

  while (i < str.length) {
    if (str[i] === "\\" && i + 1 < str.length) {
      // Escaped character - include both backslash and next char
      current += str[i] + str[i + 1];
      i += 2;
    } else if (str[i] === "|") {
      // Unescaped pipe - split here
      result.push(current);
      current = "";
      i++;
    } else {
      current += str[i];
      i++;
    }
  }
  result.push(current);

  return result;
}

// Generic helpers for reusable encoding/decoding across feature areas
export type GenericFilterOptions = Record<
  string,
  | string[]
  | (string | SingleValueOption)[]
  | Record<string, (string | SingleValueOption)[]>
>;

// Pure helper: compute UI-selected values from a filter entry and available values
// Checkboxes always show the KEPT set: "no filter" renders every option
// checked, and a `none of [excluded]` filter renders as everything-but-excluded
// checked — for stringOptions and arrayOptions alike (LFE-10717). This makes
// the deselect gesture round-trip: unchecking a value from the implicit-all
// state persists `none of [value]`, which displays as exactly that value
// unchecked.
export function computeSelectedValues(
  availableValues: string[],
  filterEntry:
    | { operator?: string; value?: unknown; type?: string }
    | undefined,
): string[] {
  if (!filterEntry) return availableValues;
  const values = (filterEntry.value as string[]) ?? [];
  if (filterEntry.operator === "none of") {
    const excluded = new Set(values);
    return availableValues.filter((v) => !excluded.has(v));
  }
  return values;
}

/**
 * Upper bound for a serialized `?filter=` value that may be written to the
 * URL. Browsers tolerate very long URLs, but the full request head (URL line
 * + cookies + headers) is capped at ~16KB by Node's HTTP server and most
 * proxies — an oversized filter query 431s the refresh/share round-trip it
 * exists for (LFE-10717). States above this budget are kept in the
 * session-storage mirror only: same-tab refreshes keep working, a copied link
 * degrades to "no filter" instead of a dead page.
 */
export const MAX_URL_FILTER_QUERY_LENGTH = 4000;

/**
 * Encodes FilterState to the legacy semicolon-delimited format
 * Format: columnId;type;key;operator;value[;target]
 * Multiple filters separated by commas
 * Array values joined with |
 */
export function encodeFiltersGeneric(filters: FilterState): string {
  return (
    encodeDelimitedArray(
      filters
        .map((f) => {
          // Determine the key field (for categoryOptions, numberObject, stringObject)
          const key =
            f.type === "numberObject" ||
            f.type === "stringObject" ||
            f.type === "booleanObject" ||
            f.type === "categoryOptions" ||
            f.type === "positionInTrace"
              ? encodeURIComponent((f as any).key || "")
              : "";

          // Encode the value
          let encodedValue: string;
          if (f.type === "datetime") {
            encodedValue = encodeURIComponent(new Date(f.value).toISOString());
          } else if (
            f.type === "stringOptions" ||
            f.type === "arrayOptions" ||
            f.type === "categoryOptions"
          ) {
            // Escape pipe characters in individual values before joining with pipe delimiter
            const escapedValues = (f.value as string[]).map(escapePipeInValue);
            encodedValue = encodeURIComponent(escapedValues.join("|"));
          } else if (f.type === "positionInTrace") {
            encodedValue =
              f.value === undefined || f.value === null
                ? ""
                : encodeURIComponent(String(f.value));
          } else {
            encodedValue = encodeURIComponent(String(f.value));
          }

          return `${f.column};${f.type};${key};${f.operator};${encodedValue}${f.target ? `;${encodeURIComponent(f.target)}` : ""}`;
        })
        .filter((s): s is string => s !== null),
      ",",
    ) || ""
  );
}

/**
 * Decodes the legacy semicolon-delimited format to FilterState
 * Format: column;type;key;operator;value[;target]
 */
export function decodeFiltersGeneric(query: string): FilterState {
  if (!query.trim()) return [];

  const decoded = decodeDelimitedArray(query, ",");
  if (!decoded) return [];

  const filters: FilterState = [];

  for (const filterString of decoded) {
    if (!filterString) continue;

    const [column, type, key, operator, encodedValue, target] =
      filterString.split(";");

    if (!column || !type || !operator || encodedValue === undefined) {
      continue;
    }

    const decodedOperator = tryDecodeFilterComponent(operator);
    const decodedValue = tryDecodeFilterComponent(encodedValue);
    const decodedTarget = tryDecodeFilterComponent(target ?? "");
    if (
      decodedOperator === undefined ||
      decodedValue === undefined ||
      decodedTarget === undefined
    ) {
      continue;
    }

    // Keep raw keys from legacy links when they cannot be percent-decoded.
    const decodedKey = tryDecodeFilterComponent(key) ?? key;
    const normalizedKey =
      type === "positionInTrace"
        ? normalizeLegacySessionPositionInTraceKey(decodedKey)
        : decodedKey;

    // Parse value based on type
    let parsedValue: any;
    if (type === "datetime") {
      parsedValue = new Date(decodedValue);
    } else if (type === "number" || type === "numberObject") {
      parsedValue = Number(decodedValue);
    } else if (type === "positionInTrace") {
      parsedValue = decodedValue === "" ? undefined : Number(decodedValue);
    } else if (
      type === "stringOptions" ||
      type === "arrayOptions" ||
      type === "categoryOptions"
    ) {
      // Split on unescaped pipe characters only, then unescape each value
      if (decodedValue) {
        parsedValue =
          splitOnUnescapedPipe(decodedValue).map(unescapePipeInValue);
      } else if (type === "arrayOptions") {
        parsedValue = [];
      } else {
        parsedValue = [""];
      }
    } else if (type === "boolean" || type === "booleanObject") {
      parsedValue = decodedValue === "true";
    } else {
      parsedValue = decodedValue;
    }

    // Build filter object
    const filter: any = {
      column,
      type,
      operator: decodedOperator,
      value: parsedValue,
      ...(decodedTarget ? { target: decodedTarget } : {}),
    };

    // Add key field for types that need it
    if (normalizedKey) {
      if (
        type === "categoryOptions" ||
        type === "numberObject" ||
        type === "booleanObject" ||
        type === "stringObject" ||
        type === "positionInTrace"
      ) {
        filter.key = normalizedKey;
      }
    }

    // Coerce the legacy `contains ""` presence spelling to `is set` so a
    // bookmarked/shared link carrying it survives instead of being dropped.
    const [coerced] = coerceLegacyEmptyMetadataFilters([filter]) as unknown[];

    const parsed = singleFilter.safeParse(coerced);
    if (parsed.success) {
      filters.push(parsed.data);
    } else {
      console.warn("Invalid filter skipped:", filter, parsed.error);
    }
  }

  return filters;
}

function tryDecodeFilterComponent(component: string): string | undefined {
  try {
    return decodeURIComponent(component);
  } catch (error) {
    if (error instanceof URIError) return undefined;
    throw error;
  }
}
