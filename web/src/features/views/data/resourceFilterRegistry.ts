import { DATASET_ITEMS_FIELD_REGISTRY } from "@/src/features/datasets/constants/datasetItemsSearchRegistry";
import { EVALUATORS_LIST_FIELD_REGISTRY } from "@/src/features/evals/v2/constants/tableSearchRegistry";
import { getExperimentsFilterConfig } from "@/src/features/experiments/components/table/filter-config";
import { experimentsFieldRegistry } from "@/src/features/experiments/constants/experimentsSearchRegistry";
import { SESSIONS_FIELD_REGISTRY } from "@/src/features/filters/config/sessionsSearchRegistry";
import { USERS_FIELD_REGISTRY } from "@/src/features/filters/config/usersSearchRegistry";
import { SESSION_COLUMN_TO_BACKEND_KEY } from "@/src/features/filters/config/sessions-config";
import { PROMPTS_FIELD_REGISTRY } from "@/src/features/prompts/constants/promptsSearchRegistry";
import { SCORES_FIELD_REGISTRY } from "@/src/features/scores/constants/scoresSearchRegistry";
import {
  createFieldRegistry,
  type FieldRegistry,
} from "@/src/features/search-bar/lib/fields";
import { SKILLS_FIELD_REGISTRY } from "@/src/features/skills/constants/skillsFilterConfig";
import { type ResourceId } from "./resources";

/** Resource requests carry structured filters, without the tables' text-search lane. */
function filtersOnly(registry: FieldRegistry): FieldRegistry {
  return createFieldRegistry({
    ...registry,
    allowFreeText: false,
    searchScopes: {},
    searchExamples: [],
    searchPlaceholder: "Filter this API request…",
    recentSearches: false,
    aiFilterPrompt: false,
  });
}

const sessions = createFieldRegistry({
  ...SESSIONS_FIELD_REGISTRY,
  fields: SESSIONS_FIELD_REGISTRY.fields.map((field) => {
    const column =
      SESSION_COLUMN_TO_BACKEND_KEY[field.filterColumn ?? field.id];
    return column
      ? {
          ...field,
          id: column,
          aliases: [field.id, ...field.aliases],
          filterColumn: column,
        }
      : field;
  }),
  columns: SESSIONS_FIELD_REGISTRY.columns.map((column) => {
    const mapped = SESSION_COLUMN_TO_BACKEND_KEY[column.id];
    return mapped
      ? {
          ...column,
          id: mapped,
          aliases: [column.id, ...(column.aliases ?? [])],
        }
      : column;
  }),
});

const registries: Partial<Record<ResourceId, FieldRegistry>> = {
  datasetItems: filtersOnly(DATASET_ITEMS_FIELD_REGISTRY),
  evaluators: filtersOnly(EVALUATORS_LIST_FIELD_REGISTRY),
  // Dataset selection uses the request's dataset id. The table's dataset-name
  // facet requires a separate name-to-id lookup that this request does not run.
  experiments: filtersOnly(
    experimentsFieldRegistry(
      getExperimentsFilterConfig(["experimentDatasetId"]),
    ),
  ),
  prompts: filtersOnly(PROMPTS_FIELD_REGISTRY),
  scores: filtersOnly(SCORES_FIELD_REGISTRY),
  sessions: filtersOnly(sessions),
  skills: filtersOnly(SKILLS_FIELD_REGISTRY),
  users: filtersOnly(USERS_FIELD_REGISTRY),
};

export function viewResourceFilterRegistry(
  resource: ResourceId,
): FieldRegistry | undefined {
  return registries[resource];
}
