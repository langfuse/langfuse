import { apiKeyFilterColumns } from "@/src/features/apiKeys/apiKeyFilterColumns";
import { fieldRegistryFromColumns } from "@/src/features/search-bar/lib/fields";

/** apiKeySearchRegistry is the search bar's field registry for the API key list */
export const apiKeySearchRegistry = fieldRegistryFromColumns(
  apiKeyFilterColumns,
  {
    id: "apiKeys",
    allowFreeText: true,
    freeTextScopeLabel: "API keys",
    searchPlaceholder: "Search API keys",
    searchExamples: ["terraform", 'permission:"Full access"', "user:ada"],
  },
);
