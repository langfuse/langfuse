import {
  DEFAULT_TOPIC_FACET_OUTPUT_CONFIG,
  topicLabelColor,
  type TopicFacet,
  type TopicLabelColor,
  type TopicFacetOutputDefinition,
  type TopicFacetOutputConfig,
} from "@langfuse/shared/topics";

export type LabelOptionDraft = {
  id: number;
  value: string;
  description: string;
  /** Hidden in views until picked; display only, not versioned. */
  hidden: boolean;
  /** Picked category hue; unset takes an automatic color. */
  color?: TopicLabelColor;
};

/** Everything the facet page edits; label rows stay in the draft while labels are off. */
export type FacetDraft = {
  name: string;
  description: string;
  prompt: string;
  withLabels: boolean;
  labelsDescription: string;
  options: LabelOptionDraft[];
  mode: TopicFacetOutputConfig["clustering"]["mode"];
};

export const MAX_LABEL_OPTIONS = 20;
// Above the longest built-in prompt, so every built-in facet can be tested and copied.
export const MAX_FACET_PROMPT_LENGTH = 10_000;

export const newLabelOption = (id: number): LabelOptionDraft => ({
  id,
  value: "",
  description: "",
  hidden: false,
});

// An example in the built-in prompts' shape: what to describe, order of checks, examples.
const STARTER_PROMPT = `Example:
Describe what made the end user ask for a human during this run. Leave out the task's subject, such as products or company names.

Decide in this order:
1. If the user asked for a human, describe what the assistant could not do, starting with the part that differs between traces.
2. Otherwise return not_applicable.

Examples:
- Needed an account change the assistant had no access to.
- Gave up after the same wrong answer twice.`;

export const EMPTY_FACET_DRAFT: FacetDraft = {
  name: "",
  description: "",
  prompt: STARTER_PROMPT,
  withLabels: false,
  labelsDescription: "",
  options: [newLabelOption(1), newLabelOption(2)],
  mode: DEFAULT_TOPIC_FACET_OUTPUT_CONFIG.clustering.mode,
};

/** A facet's newest version and its output config as an editable draft. */
export function facetDraftFromFacet(facet: TopicFacet): FacetDraft {
  const latest = facet.versions.reduce<TopicFacet["versions"][number]>(
    (max, version) => (version.version > max.version ? version : max),
    facet.versions[0],
  );
  const labels = latest?.outputDefinition?.labels;
  const { clustering, display } = facet.outputConfig;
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
          color: topicLabelColor(display, option.value),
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

/** `latest` with the clustering mode and label display edited in `draft`. */
export function withDraftOutputConfig(
  latest: FacetDraft,
  draft: FacetDraft,
): FacetDraft {
  const edited = new Map(draft.options.map((o) => [o.value.trim(), o]));
  return {
    ...latest,
    mode: draft.mode,
    options: latest.options.map((option) => {
      const match = edited.get(option.value.trim());
      return match
        ? { ...option, hidden: match.hidden, color: match.color }
        : option;
    }),
  };
}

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

/** The output config applies to labeled facets only; plain facets keep the defaults. */
export function facetDraftOutputConfig(
  draft: FacetDraft,
): TopicFacetOutputConfig | undefined {
  if (!draft.withLabels) return undefined;
  return {
    clustering: { mode: draft.mode },
    display: {
      hiddenLabels: filledOptions(draft)
        .filter((option) => option.hidden)
        .map((option) => option.value),
      labelColors: Object.fromEntries(
        filledOptions(draft).flatMap((option) =>
          option.color ? [[option.value, option.color]] : [],
        ),
      ),
    },
  };
}

/** Lowercased label names that appear more than once. */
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

/** Why the label table cannot be saved yet, or null. */
export function labelTableError(draft: FacetDraft): string | null {
  if (!draft.withLabels) return null;
  if (draft.options.some((option) => !option.value.trim()))
    return "Name every label or remove the empty row.";
  if (filledOptions(draft).length < 2) return "Add at least 2 labels.";
  if (duplicateLabelValues(draft).size > 0)
    return "Label names must be unique.";
  return null;
}

export const FACET_NAME_TAKEN = "A facet with this name already exists.";

/** Why the draft cannot be saved yet, or null. */
export function facetDraftError(draft: FacetDraft): string | null {
  if (draft.prompt.trim().length < 10)
    return "Write instructions of at least 10 characters.";
  if (draft.prompt.trim().length > MAX_FACET_PROMPT_LENGTH)
    return `Shorten the instructions to ${MAX_FACET_PROMPT_LENGTH.toLocaleString("en-US")} characters.`;
  const labels = labelTableError(draft);
  if (labels) return labels;
  if (!draft.name.trim()) return "Name the facet.";
  return null;
}

/** Which kind of save a change to an existing facet needs. */
export function facetDraftChange(
  initial: FacetDraft,
  draft: FacetDraft,
): "none" | "config" | "version" {
  const definition = (value: FacetDraft) =>
    JSON.stringify([value.prompt.trim(), facetDraftOutputDefinition(value)]);
  if (definition(initial) !== definition(draft)) return "version";
  const config = (value: FacetDraft) =>
    JSON.stringify(facetDraftOutputConfig(value) ?? null);
  return config(initial) !== config(draft) ? "config" : "none";
}
