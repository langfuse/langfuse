import {
  DEFAULT_TOPIC_FACET_SETTINGS,
  type TopicFacet,
  type TopicFacetOutputDefinition,
  type TopicFacetSettings,
} from "@langfuse/shared/topics";

export type LabelOptionDraft = {
  id: number;
  value: string;
  description: string;
  /** Hidden in views until picked. */
  hidden: boolean;
  /** Labeled, but left out of the map. */
  excluded: boolean;
};

/** Everything the facet page edits; options stay in the draft while labels are off. */
export type FacetDraft = {
  name: string;
  description: string;
  prompt: string;
  withLabels: boolean;
  labelsDescription: string;
  options: LabelOptionDraft[];
  mode: TopicFacetSettings["clustering"]["mode"];
};

export const MAX_LABEL_OPTIONS = 20;

export const newLabelOption = (id: number): LabelOptionDraft => ({
  id,
  value: "",
  description: "",
  hidden: false,
  excluded: false,
});

/** A new facet starts from a working example, as a new evaluator does. */
const STARTER_PROMPT =
  "Describe why the user contacted the assistant, as a short pattern that many runs can share. Name the kind of request, not the specific user, product or data.";

export const EMPTY_FACET_DRAFT: FacetDraft = {
  name: "",
  description: "",
  prompt: STARTER_PROMPT,
  withLabels: false,
  labelsDescription: "",
  options: [newLabelOption(1), newLabelOption(2)],
  mode: DEFAULT_TOPIC_FACET_SETTINGS.clustering.mode,
};

/** A facet's newest version and its settings as an editable draft. */
export function facetDraftFromFacet(facet: TopicFacet): FacetDraft {
  const latest = facet.versions.reduce<TopicFacet["versions"][number]>(
    (max, version) => (version.version > max.version ? version : max),
    facet.versions[0],
  );
  const labels = latest?.outputDefinition?.labels;
  const { clustering, display } = facet.settings;
  return {
    name: facet.name,
    description: facet.description,
    prompt: latest?.prompt ?? "",
    withLabels: Boolean(labels),
    labelsDescription: labels?.description ?? "",
    options: labels
      ? labels.options.map((option, index) => ({
          id: index + 1,
          value: option.value,
          description: option.description ?? "",
          hidden: display.hiddenLabels.includes(option.value),
          excluded: clustering.excludedLabels.includes(option.value),
        }))
      : EMPTY_FACET_DRAFT.options,
    mode: clustering.mode,
  };
}

const filledOptions = (draft: FacetDraft) =>
  draft.withLabels
    ? draft.options
        .map((option) => ({ ...option, value: option.value.trim() }))
        .filter((option) => option.value.length > 0)
    : [];

export function facetDraftOutputDefinition(
  draft: FacetDraft,
): TopicFacetOutputDefinition | null {
  const options = filledOptions(draft);
  if (options.length === 0) return null;
  return {
    labels: {
      ...(draft.labelsDescription.trim()
        ? { description: draft.labelsDescription.trim() }
        : {}),
      options: options.map(({ value, description }) => ({
        value,
        ...(description.trim() ? { description: description.trim() } : {}),
      })),
      shouldAllowMultipleMatches: false,
    },
  };
}

export function facetDraftSettings(draft: FacetDraft): TopicFacetSettings {
  const options = filledOptions(draft);
  return {
    clustering: {
      mode: draft.mode,
      excludedLabels: options.filter((o) => o.excluded).map((o) => o.value),
    },
    display: {
      hiddenLabels: options.filter((o) => o.hidden).map((o) => o.value),
    },
  };
}

/** Lowercased option values that appear more than once. */
export function duplicateLabelValues(draft: FacetDraft): Set<string> {
  const seen = new Set<string>();
  const duplicates = new Set<string>();
  for (const { value } of filledOptions(draft)) {
    const key = value.toLowerCase();
    if (seen.has(key)) duplicates.add(key);
    seen.add(key);
  }
  return duplicates;
}

/** Why the draft cannot be saved yet, or null. */
export function facetDraftError(draft: FacetDraft): string | null {
  if (draft.prompt.trim().length < 10)
    return "Write instructions of at least 10 characters.";
  if (draft.withLabels) {
    if (filledOptions(draft).length < 2) return "Add at least 2 labels.";
    if (duplicateLabelValues(draft).size > 0) return "Labels must be unique.";
  }
  if (!draft.name.trim()) return "Name the facet.";
  return null;
}
