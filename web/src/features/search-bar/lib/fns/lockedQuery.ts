import type { FilterState } from "@langfuse/shared";
import type { FieldRegistry } from "../fields";
import { filterStateToQueryText } from "../filter-state-to-query";
import { deriveQueryTokens } from "./deriveQueryTokens";

/** Filters as search-bar tokens for display only: the host applies them and the bar cannot edit them. */
export function lockedQuery(filters: FilterState, registry: FieldRegistry) {
  const { text } = filterStateToQueryText(filters, {}, registry);
  return {
    value: text,
    tokens: deriveQueryTokens({
      draft: text,
      scoreTypes: undefined,
      registry,
      showDiagnostics: false,
      fieldReason: undefined,
      freeTextReason: undefined,
    }),
  };
}
