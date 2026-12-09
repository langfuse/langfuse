import type { ColumnDefinition, FilterState } from "@langfuse/shared";
import { orderedFacetTopics, type TopicTraceQuery } from "./facet-topics";
import { UNASSIGNED_TOPIC_ID } from "./prepare-topic-display";
import {
  buildTopicFilterOptions,
  type CrossFacetTopicFilter,
  topicRuleFilterError,
} from "@langfuse/shared/topics";
import {
  createFieldRegistry,
  fieldRegistryFromColumns,
  withFieldOptions,
  withKeyedFieldOptions,
} from "@/src/features/search-bar/lib/fields";
import { quoteIfNeeded } from "@/src/features/search-bar/lib/quoting";
import { topicsFilterRegistry } from "./useTopicTraceFilter";

export type TopicFilterFacet = {
  facetId?: string;
  name: string;
  topics: readonly { id: string; name: string }[];
  map?: { topics: readonly { id: string; name: string }[] } | null;
};

export const TOPIC_ASSIGNMENT_OPTIONS = [
  { value: "assigned", displayValue: "In a topic" },
  { value: "outlier", displayValue: "Outlier" },
  { value: "no_topic", displayValue: "No topic" },
  { value: "awaiting_map", displayValue: "Awaiting update" },
];

export function createTopicTraceRegistry(
  facetName?: string,
  {
    traceFields = false,
    topics,
    allFacets,
  }: {
    /** Adds the trace fields a rule filters on, matched on the server. */
    traceFields?: boolean;
    /** Hydrates stable-ID ↔ display-name options for `topics.<facetName>`. */
    topics?: readonly { id: string; name: string }[];
    /** All facets in the current map; enables cross-facet `topics.<Facet>` filters and options. */
    allFacets?: readonly TopicFilterFacet[];
  } = {},
) {
  const topicsColumn: ColumnDefinition = {
    id: "topics",
    name: "Topics",
    type: "categoryOptions",
    internal: "topics",
    options: [],
  };
  const assignmentColumn: ColumnDefinition = {
    id: "assignment",
    name: "Assignment state",
    type: "stringOptions",
    internal: "assignment",
    options: TOPIC_ASSIGNMENT_OPTIONS,
  };
  const topicRegistry = fieldRegistryFromColumns([assignmentColumn], {
    id: "topics",
    fields: {
      assignment: { aliases: ["state", "status"] },
    },
  });
  const traceRegistry = traceFields ? topicsFilterRegistry : null;
  // A later alias wins in the registry, so trace fields must not claim a topic field's name.
  const topicNames = new Set(
    ["topics"]
      .concat(topicRegistry.fields.flatMap((f) => [f.id, ...f.aliases]))
      .map((name) => name.toLowerCase()),
  );
  const hasOtherFacets = Boolean(
    allFacets && allFacets.some((facet) => facet.name !== facetName),
  );
  const exampleFacet = facetName ? quoteIfNeeded(facetName) : "Intent";
  const siblingExampleFacet = allFacets?.find(
    (facet) => facet.name !== facetName,
  );
  const siblingExampleTopic = siblingExampleFacet
    ? facetAllTopics(siblingExampleFacet)[0]
    : undefined;
  const crossFacetExample =
    siblingExampleFacet && siblingExampleTopic
      ? [
          `topics.${quoteIfNeeded(siblingExampleFacet.name)}:${quoteIfNeeded(siblingExampleTopic.name)}`,
        ]
      : [];
  // The view reads plain filters, not a predicate.
  const registry = createFieldRegistry({
    ...(traceRegistry ?? topicRegistry),
    id: "topics",
    predicateSource: null,
    keyedOptionNamespaces: { topics: "topics" },
    promoteKeyedOptionKeys: hasOtherFacets,
    fields: [
      ...topicRegistry.fields,
      ...(traceRegistry?.fields ?? []).map((field) => ({
        ...field,
        aliases: field.aliases.filter(
          (alias) => !topicNames.has(alias.toLowerCase()),
        ),
      })),
    ],
    columns: [
      topicsColumn,
      ...topicRegistry.columns,
      ...(traceRegistry?.columns ?? []),
    ],
    allowFreeText: true,
    aiFilterPrompt: false,
    defaultSearchType: ["id"],
    freeTextScopeLabel: "topic names and exact trace IDs",
    searchExamples: [
      `topics.${exampleFacet}:"Billing questions"`,
      ...crossFacetExample,
      'assignment:"Outlier"',
      ...(traceRegistry?.searchExamples ?? []),
    ],
    filterStateErrors: (filters) => {
      const [topicFilters, traceFilters] = splitTopicTraceFilters(filters);
      const traceError = traceRegistry
        ? topicRuleFilterError(traceFilters)
        : traceFilters.length > 0 &&
          "This view filters by topic and assignment state only.";
      return [
        ...(topicFilters.some(
          (filter) =>
            (filter.column === "topics" && filter.type !== "categoryOptions") ||
            (filter.column === "assignment" && filter.type !== "stringOptions"),
        )
          ? ["Topics and assignment states take exact selections."]
          : []),
        ...unknownFacetErrors(topicFilters, facetName, allFacets),
        ...(traceError ? [traceError] : []),
      ];
    },
  });
  const withAssignment = withFieldOptions(
    registry,
    "assignment",
    TOPIC_ASSIGNMENT_OPTIONS,
  );
  const keyedOptions: Record<
    string,
    ReturnType<typeof buildTopicFilterOptions>
  > = {};
  if (allFacets) {
    for (const facet of allFacets) {
      keyedOptions[facet.name] = buildTopicFilterOptions(facetAllTopics(facet));
    }
  }
  if (facetName && topics) {
    keyedOptions[facetName] = buildTopicFilterOptions(topics);
  }
  return Object.keys(keyedOptions).length > 0
    ? withKeyedFieldOptions(withAssignment, "topics", keyedOptions)
    : withAssignment;
}

const TOPIC_COLUMNS = new Set(["topics", "assignment"]);

/** Topic and assignment filters run on topic results; the rest are tracing filters on the trace. */
function splitTopicTraceFilters(
  filters: FilterState,
): [FilterState, FilterState] {
  return [
    filters.filter((filter) => TOPIC_COLUMNS.has(filter.column)),
    filters.filter((filter) => !TOPIC_COLUMNS.has(filter.column)),
  ];
}

/**
 * Drops retired topic values from `topics.<Facet>` filters once the active
 * map's facets have loaded. Keeps valid sibling values, non-topic filters,
 * and empty clauses intact; returns `filters` unchanged when nothing is stale.
 */
export function pruneStaleTopicFilters(
  filters: FilterState,
  allFacets: readonly TopicFilterFacet[],
): FilterState {
  if (filters.length === 0 || allFacets.length === 0) return filters;
  const lookupsByFacet = new Map<TopicFilterFacet, TopicFilterLookup>();
  let changed = false;
  const pruned: FilterState = [];
  for (const filter of filters) {
    if (
      filter.column !== "topics" ||
      filter.type !== "categoryOptions" ||
      filter.value.length === 0
    ) {
      pruned.push(filter);
      continue;
    }
    const facet = findTopicFilterFacet(allFacets, filter.key);
    if (!facet) {
      changed = true;
      continue;
    }
    let lookup = lookupsByFacet.get(facet);
    if (!lookup) {
      lookup = topicFilterLookup(facetAllTopics(facet));
      lookupsByFacet.set(facet, lookup);
    }
    const validValues = filter.value.filter(
      (value) => resolveTopicFilterValue(value, lookup).length > 0,
    );
    if (validValues.length === filter.value.length) {
      pruned.push(filter);
      continue;
    }
    changed = true;
    if (validValues.length > 0) {
      pruned.push({ ...filter, value: validValues });
    }
  }
  return changed ? pruned : filters;
}

/**
 * Splits filters into active-facet filters, sibling-facet filters, and tracing
 * filters. `otherFacetTopics` is null when an `any of` sibling filter targets a
 * facet or topic absent from this map (matches nothing).
 */
export function partitionTopicTraceFilters(
  filters: FilterState,
  activeFacet: TopicFilterFacet | undefined,
  allFacets: readonly TopicFilterFacet[] = [],
): {
  activeFacetFilters: FilterState;
  otherFacetFilters: FilterState;
  otherFacetTopics: CrossFacetTopicFilter[] | null;
  traceFieldFilters: FilterState;
} {
  let lookupFacets: readonly TopicFilterFacet[] = allFacets;
  if (lookupFacets.length === 0) {
    lookupFacets = activeFacet ? [activeFacet] : [];
  }
  const activeFacetFilters: FilterState = [];
  const otherFacetFilters: FilterState = [];
  const traceFieldFilters: FilterState = [];
  for (const filter of filters) {
    if (filter.column === "assignment") {
      activeFacetFilters.push(filter);
    } else if (filter.column === "topics") {
      if (filter.type !== "categoryOptions") {
        activeFacetFilters.push(filter);
      } else {
        const matched = findTopicFilterFacet(lookupFacets, filter.key);
        if (
          activeFacet &&
          ((matched && isSameTopicFilterFacet(matched, activeFacet)) ||
            (!matched && isFacetNameMatch(filter.key, activeFacet.name)))
        ) {
          activeFacetFilters.push(filter);
        } else {
          otherFacetFilters.push(filter);
        }
      }
    } else {
      traceFieldFilters.push(filter);
    }
  }
  const otherFacetTopics = resolveOtherFacetTopics(
    otherFacetFilters,
    activeFacet,
    lookupFacets,
  );
  return {
    activeFacetFilters,
    otherFacetFilters,
    otherFacetTopics,
    traceFieldFilters,
  };
}

function resolveOtherFacetTopics(
  otherFacetFilters: FilterState,
  activeFacet: TopicFilterFacet | undefined,
  allFacets: readonly TopicFilterFacet[],
): CrossFacetTopicFilter[] | null {
  const resolved: CrossFacetTopicFilter[] = [];
  for (const filter of otherFacetFilters) {
    if (filter.column !== "topics" || filter.type !== "categoryOptions")
      return null;
    if (filter.value.length === 0) continue;
    const facet = findTopicFilterFacet(allFacets, filter.key);
    if (
      !facet ||
      !facet.facetId ||
      (activeFacet && isSameTopicFilterFacet(facet, activeFacet))
    ) {
      if (filter.operator === "any of") return null;
      continue;
    }
    const lookup = topicFilterLookup(facetAllTopics(facet));
    const topicIds = [
      ...new Set(
        filter.value.flatMap((value) => resolveTopicFilterValue(value, lookup)),
      ),
    ];
    if (topicIds.length === 0) {
      if (filter.operator === "any of") return null;
      continue;
    }
    resolved.push({
      facetId: facet.facetId,
      operator: filter.operator,
      topicIds,
    });
  }
  return resolved;
}

/**
 * Builds structured `topics` filters for "Open in Tracing" (v4 live maps).
 * Returns undefined when Tracing's `topics` column cannot express the view
 * (trace fields, assignment states, search text, or no positive topic filter
 * while unassigned traces are shown).
 */
export function topicTracingFilters(
  filters: FilterState,
  searchQuery: string | null,
  activeFacet: TopicFilterFacet,
  allFacets: readonly TopicFilterFacet[] = [activeFacet],
  { assignedOnly = false }: { assignedOnly?: boolean } = {},
): FilterState | undefined {
  if (searchQuery?.trim()) return undefined;
  const {
    activeFacetFilters,
    otherFacetFilters,
    otherFacetTopics,
    traceFieldFilters,
  } = partitionTopicTraceFilters(filters, activeFacet, allFacets);
  if (traceFieldFilters.length > 0 || otherFacetTopics === null)
    return undefined;
  if (activeFacetFilters.some((filter) => filter.column === "assignment"))
    return undefined;
  const combined = [...activeFacetFilters, ...otherFacetFilters];

  const lookupFacets = allFacets.length > 0 ? allFacets : [activeFacet];
  const out: FilterState = [];
  let hasPositiveActiveFacetFilter = false;
  for (const filter of combined) {
    if (filter.column !== "topics" || filter.type !== "categoryOptions")
      return undefined;
    if (filter.value.length === 0) continue;
    const facet = findTopicFilterFacet(lookupFacets, filter.key);
    if (!facet) {
      if (filter.operator === "any of") return undefined;
      continue;
    }
    const lookup = topicFilterLookup(facetAllTopics(facet));
    const topicIds = [
      ...new Set(
        filter.value.flatMap((value) => resolveTopicFilterValue(value, lookup)),
      ),
    ];
    if (topicIds.length === 0) {
      if (filter.operator === "any of") return undefined;
      continue;
    }
    if (
      filter.operator === "any of" &&
      isSameTopicFilterFacet(facet, activeFacet)
    ) {
      hasPositiveActiveFacetFilter = true;
    }
    out.push({
      column: "topics",
      type: "categoryOptions",
      key: facet.name,
      operator: filter.operator,
      value: topicIds,
    });
  }
  // Assigned-only means "in any of the active facet's topics", which Tracing can match exactly.
  if (assignedOnly && !hasPositiveActiveFacetFilter) {
    const allTopicIds = facetAllTopics(activeFacet)
      .map((topic) => topic.id)
      .filter((id) => id !== UNASSIGNED_TOPIC_ID);
    if (allTopicIds.length === 0) return undefined;
    out.push({
      column: "topics",
      type: "categoryOptions",
      key: activeFacet.name,
      operator: "any of",
      value: allTopicIds,
    });
  }
  // Tracing's `none of` (`NOT IN`) also matches traces outside the map, so a link needs a positive filter.
  return out.some((filter) => filter.operator === "any of") ? out : undefined;
}

/** One topic picked in the list, treemap, or scatter, as a search-bar filter; null picks unassigned traces. */
export function pickedTopicFilters(
  facetName: string,
  topicId: string | null,
): FilterState {
  if (topicId === null)
    return [
      {
        column: "assignment",
        type: "stringOptions",
        operator: "none of",
        value: ["assigned"],
      },
    ];
  return [
    {
      column: "topics",
      type: "categoryOptions",
      key: facetName,
      operator: "any of",
      value: [topicId],
    },
  ];
}

/** The topic the search bar holds when it is exactly one picked topic on this facet. */
export function pickedTopicId(
  filters: FilterState,
  facet: TopicFilterFacet,
  searchQuery: string | null = null,
): string | null {
  if (searchQuery?.trim() || filters.length !== 1) return null;
  const [filter] = filters;
  if (
    filter?.column === "topics" &&
    filter.type === "categoryOptions" &&
    isFacetNameMatch(filter.key, facet.name) &&
    filter.operator === "any of" &&
    filter.value.length === 1
  ) {
    const matches = resolveTopicFilterValue(
      filter.value[0]!,
      topicFilterLookup(facetAllTopics(facet)),
    );
    return matches.length === 1 ? matches[0]! : null;
  }
  if (
    filter?.column === "assignment" &&
    filter.type === "stringOptions" &&
    filter.operator === "none of" &&
    filter.value.length === 1 &&
    filter.value[0] === "assigned"
  )
    return UNASSIGNED_TOPIC_ID;
  return null;
}

export function filterTopicTraces<Row extends TopicTraceRow>(
  rows: readonly Row[],
  filters: FilterState,
  searchQuery: string | null,
  facet: TopicFilterFacet,
): Row[] {
  const phrase = searchQuery?.trim() ?? "";
  const lookup = topicFilterLookup(facetAllTopics(facet));
  return rows.filter((row) => {
    if (phrase && !matchesSearch(row, phrase)) return false;
    return splitTopicTraceFilters(filters)[0].every((filter) => {
      if (filter.column === "topics") {
        if (
          filter.type !== "categoryOptions" ||
          !isFacetNameMatch(filter.key, facet.name)
        )
          return false;
        const matchedIds = new Set(
          filter.value.flatMap((value) =>
            resolveTopicFilterValue(value, lookup),
          ),
        );
        const matches = row.topicId !== null && matchedIds.has(row.topicId);
        return filter.operator === "any of" ? matches : !matches;
      }
      if (filter.column === "assignment") {
        if (filter.type !== "stringOptions") return false;
        const matches = filter.value.includes(getTopicAssignment(row.outcome));
        return filter.operator === "any of" ? matches : !matches;
      }
      return false;
    });
  });
}

/** Same matching as the server: a topic name containing the phrase, or the exact trace ID. */
function matchesSearch(
  row: Pick<TopicTraceRow, "traceId" | "topicName">,
  phrase: string,
) {
  return (
    row.traceId === phrase ||
    Boolean(row.topicName?.toLowerCase().includes(phrase.toLowerCase()))
  );
}

const STATUSES_BY_ASSIGNMENT = {
  assigned: ["assigned"],
  outlier: ["outlier"],
  awaiting_map: ["awaiting_map"],
  no_topic: [
    "not_applicable",
    "insufficient_input",
    "empty_input",
    "input_too_large",
  ],
} as const;
type ServerStatus =
  (typeof STATUSES_BY_ASSIGNMENT)[keyof typeof STATUSES_BY_ASSIGNMENT][number];

/** Values every `any of` keeps, minus those any `none of` drops; undefined when unconstrained. */
function selection(filters: FilterState, column: string) {
  let include: Set<string> | undefined;
  const exclude = new Set<string>();
  for (const filter of filters) {
    if (filter.column !== column || filter.type !== "stringOptions") continue;
    if (filter.operator === "none of")
      filter.value.forEach((value) => exclude.add(value));
    else
      include = new Set(
        filter.value.filter((value) => !include || include.has(value)),
      );
  }
  return { include, exclude };
}

/**
 * The server query for the toolbar's filters and search. Returns null when
 * the selection matches nothing. Search finds topics by name, or else one
 * trace by its exact ID; summary text is not searched.
 */
export function topicTraceQuery(
  filters: FilterState,
  searchQuery: string | null,
  facet: TopicFilterFacet,
  {
    assignedOnly = false,
    allFacets,
  }: {
    assignedOnly?: boolean;
    allFacets?: readonly TopicFilterFacet[];
  } = {},
): TopicTraceQuery | null {
  const query: TopicTraceQuery = assignedOnly ? { assigned: true } : {};
  const {
    activeFacetFilters,
    otherFacetFilters,
    otherFacetTopics,
    traceFieldFilters,
  } = partitionTopicTraceFilters(filters, facet, allFacets ?? []);
  if (allFacets) {
    if (otherFacetTopics === null) return null;
    if (otherFacetTopics.length > 0) query.otherFacetTopics = otherFacetTopics;
  } else if (otherFacetFilters.length > 0) {
    return null;
  }
  if (traceFieldFilters.length > 0) query.filter = traceFieldFilters;

  const topics = facetAllTopics(facet);
  const lookup = topicFilterLookup(topics);

  let include: Set<string> | undefined;
  const exclude = new Set<string>();
  for (const filter of activeFacetFilters) {
    if (filter.column !== "topics") continue;
    if (
      filter.type !== "categoryOptions" ||
      !isFacetNameMatch(filter.key, facet.name)
    )
      return null;
    const ids = filter.value.flatMap((value) =>
      resolveTopicFilterValue(value, lookup),
    );
    if (filter.operator === "none of") {
      ids.forEach((id) => exclude.add(id));
    } else {
      include = new Set(ids.filter((id) => !include || include.has(id)));
    }
  }

  const phrase = searchQuery?.trim() ?? "";
  if (phrase) {
    const named = topics
      .filter((topic) =>
        topic.name.toLowerCase().includes(phrase.toLowerCase()),
      )
      .map((topic) => topic.id);
    if (named.length > 0)
      include = new Set(named.filter((id) => !include || include.has(id)));
    else query.traceId = phrase;
  }
  if (include) {
    const values = [...include].filter((id) => !exclude.has(id));
    if (values.length === 0) return null;
    query.topicIds = { operator: "any of", values };
  } else if (exclude.size > 0) {
    query.topicIds = {
      operator: "none of",
      values: [...exclude],
    };
  }

  const assignment = selection(activeFacetFilters, "assignment");
  const expand = (values: Iterable<string>) =>
    [...values].flatMap((value): ServerStatus[] =>
      value in STATUSES_BY_ASSIGNMENT
        ? [
            ...STATUSES_BY_ASSIGNMENT[
              value as keyof typeof STATUSES_BY_ASSIGNMENT
            ],
          ]
        : [],
    );
  if (assignment.include) {
    const values = expand(
      [...assignment.include].filter((value) => !assignment.exclude.has(value)),
    );
    if (values.length === 0) return null;
    query.statuses = { operator: "any of", values };
  } else if (assignment.exclude.size > 0)
    query.statuses = {
      operator: "none of",
      values: expand(assignment.exclude),
    };
  return query;
}

/** @internal */
export function getTopicAssignment(outcome: string) {
  if (
    outcome === "assigned" ||
    outcome === "outlier" ||
    outcome === "awaiting_map"
  )
    return outcome;
  return "no_topic";
}

function facetAllTopics(facet: TopicFilterFacet) {
  return orderedFacetTopics({
    topics: facet.topics,
    map: facet.map ?? null,
  });
}

function unknownFacetErrors(
  topicFilters: FilterState,
  facetName: string | undefined,
  allFacets: readonly TopicFilterFacet[] | undefined,
): string[] {
  const facetNames = (allFacets ?? []).map((facet) => facet.name);
  if (
    facetName &&
    !facetNames.some((name) => isFacetNameMatch(name, facetName))
  )
    facetNames.push(facetName);
  if (facetNames.length === 0) return [];
  const unknownKeys = topicFilters.flatMap((filter) =>
    filter.column === "topics" &&
    filter.type === "categoryOptions" &&
    !facetNames.some((name) => isFacetNameMatch(filter.key, name))
      ? [filter.key]
      : [],
  );
  if (unknownKeys.length === 0) return [];
  const known = facetNames.map((name) => `topics.${quoteIfNeeded(name)}`);
  if (known.length === 1) return [`This view filters by ${known[0]} only.`];
  return [
    `This map has no ${unknownKeys.map((key) => `topics.${quoteIfNeeded(key)}`).join(", ")} facet. Use ${known.join(" or ")}.`,
  ];
}

function isFacetNameMatch(key: string, facetName: string) {
  return key === facetName || key.toLowerCase() === facetName.toLowerCase();
}

function isSameTopicFilterFacet(a: TopicFilterFacet, b: TopicFilterFacet) {
  if (a.facetId && b.facetId) return a.facetId === b.facetId;
  return isFacetNameMatch(a.name, b.name);
}

function findTopicFilterFacet(
  facets: readonly TopicFilterFacet[],
  key: string,
): TopicFilterFacet | undefined {
  const lower = key.toLowerCase();
  return (
    facets.find((facet) => facet.name === key) ??
    facets.find((facet) => facet.name.toLowerCase() === lower)
  );
}

type TopicFilterLookup = {
  idSet: Set<string>;
  idByDisplayValue: Map<string, string>;
  idsByName: Map<string, string[]>;
};

function topicFilterLookup(
  topics: readonly { id: string; name: string }[],
): TopicFilterLookup {
  const idSet = new Set<string>();
  const idsByName = new Map<string, string[]>();
  for (const topic of topics) {
    idSet.add(topic.id);
    const ids = idsByName.get(topic.name) ?? [];
    ids.push(topic.id);
    idsByName.set(topic.name, ids);
  }
  const idByDisplayValue = new Map(
    buildTopicFilterOptions(topics).map((option) => [
      option.displayValue,
      option.value,
    ]),
  );
  return { idSet, idByDisplayValue, idsByName };
}

function resolveTopicFilterValue(
  value: string,
  lookup: TopicFilterLookup,
): string[] {
  if (lookup.idSet.has(value)) return [value];
  const byDisplay = lookup.idByDisplayValue.get(value);
  if (byDisplay !== undefined) return [byDisplay];
  return lookup.idsByName.get(value) ?? [];
}

type TopicTraceRow = {
  traceId: string;
  summary: string | null;
  topicId: string | null;
  topicName: string | null;
  outcome: string;
};
