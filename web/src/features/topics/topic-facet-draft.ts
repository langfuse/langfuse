import type {
  TopicFacetClusteringMode,
  TopicFacetOutputDefinition,
} from "@langfuse/shared/topics";

export type CategoryDraft = {
  id: number;
  label: string;
  defaultHidden: boolean;
};

export const MAX_CATEGORIES = 20;

export const INITIAL_CATEGORIES: CategoryDraft[] = [
  { id: 1, label: "High", defaultHidden: false },
  { id: 2, label: "Medium", defaultHidden: false },
  { id: 3, label: "Low", defaultHidden: true },
];

export function trimCategories(categories: readonly CategoryDraft[]) {
  return categories
    .map((item) => ({ ...item, label: item.label.trim() }))
    .filter((item) => item.label.length > 0);
}

/** Lowercased labels that appear more than once. */
export function duplicateCategoryLabels(categories: readonly CategoryDraft[]) {
  const seen = new Set<string>();
  const duplicates = new Set<string>();
  for (const item of trimCategories(categories)) {
    const normalized = item.label.toLowerCase();
    if (seen.has(normalized)) duplicates.add(normalized);
    seen.add(normalized);
  }
  return duplicates;
}

export function categoriesAreValid(categories: readonly CategoryDraft[]) {
  return (
    trimCategories(categories).length >= 2 &&
    duplicateCategoryLabels(categories).size === 0
  );
}

export function buildFacetOutputDefinition({
  categories,
  labelDescription,
  clusteringMode,
}: {
  categories: readonly CategoryDraft[];
  labelDescription: string;
  clusteringMode: TopicFacetClusteringMode;
}): TopicFacetOutputDefinition {
  const trimmed = trimCategories(categories);
  return {
    labels: {
      ...(labelDescription.trim()
        ? { description: labelDescription.trim() }
        : {}),
      categories: trimmed.map((item) => item.label),
      shouldAllowMultipleMatches: false,
      defaultHidden: trimmed
        .filter((item) => item.defaultHidden)
        .map((item) => item.label),
    },
    clusteringMode,
  };
}

/** Everything the facet page edits; categories stay in the draft while switched off. */
export type FacetDraft = {
  name: string;
  description: string;
  prompt: string;
  categorize: boolean;
  guidance: string;
  categories: CategoryDraft[];
  clusteringMode: TopicFacetClusteringMode;
};

export const EMPTY_FACET_DRAFT: FacetDraft = {
  name: "",
  description: "",
  prompt: "",
  categorize: false,
  guidance: "",
  categories: INITIAL_CATEGORIES,
  clusteringMode: "per_label",
};

/** A facet's latest version as an editable draft. */
export function facetDraftFromFacet(facet: {
  name: string;
  description: string;
  versions: {
    prompt: string;
    outputDefinition?: TopicFacetOutputDefinition | null;
  }[];
}): FacetDraft {
  const latest = facet.versions[0];
  const labels = latest?.outputDefinition?.labels;
  return {
    name: facet.name,
    description: facet.description,
    prompt: latest?.prompt ?? "",
    categorize: Boolean(labels),
    guidance: labels?.description ?? "",
    categories: labels
      ? labels.categories.map((label, index) => ({
          id: index + 1,
          label,
          defaultHidden: labels.defaultHidden.includes(label),
        }))
      : INITIAL_CATEGORIES,
    clusteringMode:
      latest?.outputDefinition?.clusteringMode ??
      EMPTY_FACET_DRAFT.clusteringMode,
  };
}

export function facetDraftOutputDefinition(
  draft: FacetDraft,
): TopicFacetOutputDefinition | null {
  return draft.categorize
    ? buildFacetOutputDefinition({
        categories: draft.categories,
        labelDescription: draft.guidance,
        clusteringMode: draft.clusteringMode,
      })
    : null;
}

export function facetDraftIsValid(draft: FacetDraft) {
  return (
    draft.name.trim().length > 0 &&
    draft.prompt.trim().length >= 10 &&
    (!draft.categorize || categoriesAreValid(draft.categories))
  );
}
