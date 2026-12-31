import { apiKeyFilterColumns } from "@/src/features/apiKeys/constants/apiKeyFilterColumns";
import { type ObservedOptions } from "@/src/features/search-bar/lib/observed-options";

/** apiKeySearchObserved marks every field's values as loaded and empty, so the search bar suggests no values */
export function apiKeySearchObserved(): ObservedOptions {
  return Object.fromEntries(
    apiKeyFilterColumns.map((column) => [column.id, []]),
  );
}
