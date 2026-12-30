import { GATEWAY_VIRTUAL_MODEL_PREFIX } from "@/src/features/ai-gateway/constants/gatewayVirtualModels";
import { matchesGatewayPatterns } from "./matchesGatewayPatterns";
import { toTypedGatewayPattern } from "./toTypedGatewayPattern";

const EXCLUDE_PREFIX = "-";
const MAX_ITEM_SUGGESTIONS = 50;
const DEFAULT_MAX_EMPTY_EXAMPLES = 2;
const WILDCARD_PREFIX_RE = /^([^/]+\/|[^./-]+-|[a-z0-9]+(?:\.[a-z0-9]+)*\.)/i;

const toSourceName = (slug: string) => slug.split(":")[0] ?? "";

type GatewayPatternCatalogSource = {
  name: string;
  isCatalogUnknown: boolean;
};

type GatewayPatternCatalogItem<TMeta = undefined> = {
  slug: string;
  name: string;
  meta: TMeta;
};

type GatewayPatternCatalogVirtualItem = {
  slug: string;
  fullSlug: string;
};

export type GatewayPatternCatalog<TMeta = undefined> = {
  sources: readonly GatewayPatternCatalogSource[];
  items: readonly GatewayPatternCatalogItem<TMeta>[];
  virtualItems?: readonly GatewayPatternCatalogVirtualItem[];
};

export type GatewayPatternSuggestion<TMeta = undefined> =
  | { kind: "all"; pattern: null }
  | { kind: "source"; pattern: string }
  | { kind: "virtual"; pattern: string }
  | { kind: "pattern"; pattern: string }
  | { kind: "item"; pattern: string; meta: TMeta }
  | { kind: "typed-pattern"; pattern: string };

type GetGatewayPatternSuggestionsOptions = {
  /** Lowercase phrase matching the "All ..." sentinel (e.g. "all models" or "all tools"). */
  allSearchText: string;
  allowAllWhenNonEmpty?: boolean;
  /** Ranks items when selecting representative empty-state examples (higher wins). */
  compareExampleItems?: (candidate: string, current: string) => number;
  /** Marks low-signal items skipped when choosing empty-state wildcard prefixes. */
  isIgnoredExampleItem?: (name: string) => boolean;
  maxEmptyExamples?: number;
  /** See `toTypedGatewayPattern`. */
  matchItemNameOnly?: boolean;
};

/**
 * Shared autocomplete suggestion engine for gateway `source:item` glob/exclude
 * pattern pickers (both model connections/models and MCP servers/tools).
 */
export function getGatewayPatternSuggestions<TMeta = undefined>(
  query: string,
  catalog: GatewayPatternCatalog<TMeta>,
  patterns: readonly string[],
  options: GetGatewayPatternSuggestionsOptions,
): GatewayPatternSuggestion<TMeta>[] {
  const allowAllWhenNonEmpty = options.allowAllWhenNonEmpty ?? false;
  const canSuggestAll = patterns.length === 0 || allowAllWhenNonEmpty;
  const excludes = patterns.filter((pattern) =>
    pattern.startsWith(EXCLUDE_PREFIX),
  );
  const suggestableItems = catalog.items.filter((item) =>
    matchesGatewayPatterns(excludes, item.slug),
  );
  const suggestableVirtualItems = (catalog.virtualItems ?? []).filter((item) =>
    matchesGatewayPatterns(excludes, item.fullSlug),
  );
  const itemSourceNames = new Set(
    suggestableItems.map((item) => toSourceName(item.slug)),
  );
  const sourceNames = catalog.sources
    .filter((source) =>
      source.isCatalogUnknown
        ? matchesGatewayPatterns(excludes, `${source.name}:*`)
        : itemSourceNames.has(source.name),
    )
    .map((source) => source.name);

  const trimmed = query.trim();
  if (!trimmed) {
    return buildEmptySuggestions(
      sourceNames,
      suggestableItems,
      suggestableVirtualItems,
      patterns,
      options,
    );
  }

  const prefix = trimmed.startsWith(EXCLUDE_PREFIX) ? EXCLUDE_PREFIX : "";
  const term = trimmed.slice(prefix.length).trim();
  if (!term) {
    return [
      ...sourceNames.map((name) => ({
        kind: "source" as const,
        pattern: `${prefix}${name}:*`,
      })),
      ...(suggestableVirtualItems.length > 0
        ? [
            {
              kind: "virtual" as const,
              pattern: `${prefix}${GATEWAY_VIRTUAL_MODEL_PREFIX}*`,
            },
          ]
        : []),
    ];
  }

  const typedPattern = toTypedGatewayPattern(trimmed, options);
  if (typedPattern === null) return [];
  if (typedPattern === "*" && canSuggestAll) {
    return [{ kind: "all", pattern: null }];
  }

  const needle = term.toLowerCase();
  const hasWildcard = term.includes("*");
  const wordPatterns =
    hasWildcard || term.includes(":")
      ? []
      : [
          typedPattern,
          ...(options.matchItemNameOnly ? [] : [`${prefix}*:*${term}*`]),
        ];
  const allMatch: GatewayPatternSuggestion<TMeta>[] =
    canSuggestAll &&
    !prefix &&
    needle.length >= 2 &&
    options.allSearchText.startsWith(needle)
      ? [{ kind: "all", pattern: null }]
      : [];

  const sources = matchSources(sourceNames, needle).map((name) => ({
    kind: "source" as const,
    pattern: `${prefix}${name}:*`,
  }));

  const virtualPrefixMatches: GatewayPatternSuggestion<TMeta>[] =
    suggestableVirtualItems.length > 0 &&
    needle.length >= 2 &&
    GATEWAY_VIRTUAL_MODEL_PREFIX.startsWith(needle)
      ? [
          {
            kind: "virtual",
            pattern: `${prefix}${GATEWAY_VIRTUAL_MODEL_PREFIX}*`,
          },
        ]
      : [];

  const matchingVirtualItems = suggestableVirtualItems
    .filter(
      (item) =>
        item.fullSlug.toLowerCase().includes(needle) ||
        item.slug.toLowerCase().includes(needle),
    )
    .slice(0, MAX_ITEM_SUGGESTIONS)
    .map((item) => ({
      kind: "virtual" as const,
      pattern: `${prefix}${item.fullSlug}`,
    }));

  const matchingItems = suggestableItems.filter((item) =>
    item.slug.toLowerCase().includes(needle),
  );
  const toItemSuggestion = (
    item: GatewayPatternCatalogItem<TMeta>,
  ): GatewayPatternSuggestion<TMeta> => ({
    kind: "item",
    pattern: `${prefix}${item.slug}`,
    meta: item.meta,
  });
  const exactItems = matchingItems
    .filter(
      (item) =>
        item.slug.toLowerCase() === needle ||
        (!needle.includes(":") && item.name.toLowerCase() === needle),
    )
    .map(toItemSuggestion);

  const queryPatterns = hasWildcard
    ? []
    : buildTypedSyntaxSuggestions(
        term,
        prefix,
        wordPatterns,
        sources,
        suggestableItems,
        matchingItems,
        !prefix && patterns.some((p) => !p.startsWith(EXCLUDE_PREFIX))
          ? patterns
          : null,
        options,
      );

  const items = matchingItems
    .slice(0, MAX_ITEM_SUGGESTIONS)
    .map(toItemSuggestion);

  // Enter picks the first option: an exact name, then the word itself, then partial matches.
  // A name shared by several items is not exact, so Enter does not pick just one of them.
  const isSharedItemName = exactItems.length > 1;
  const exactSources = sources.filter(
    ({ pattern }) => pattern.toLowerCase() === `${prefix}${needle}:*`,
  );
  const exactMatches = exactItems.length > 0 ? exactItems : exactSources;
  const itemNamePatterns =
    needle !== options.allSearchText &&
    (allMatch.length > 0 || sources.length > 0 || isSharedItemName)
      ? wordPatterns.map((pattern) => ({ kind: "pattern" as const, pattern }))
      : [];
  const leadingMatches = options.matchItemNameOnly
    ? [...(isSharedItemName ? [] : exactMatches), ...itemNamePatterns]
    : [];

  const matches = dedupeSuggestions(
    [
      ...leadingMatches,
      ...allMatch,
      ...sources,
      ...virtualPrefixMatches,
      ...matchingVirtualItems,
      ...exactItems,
      ...queryPatterns,
      ...items,
    ],
    hasWildcard ? typedPattern : null,
  );
  if (term.endsWith(":") && matches.length > 0) {
    return matches;
  }
  const typed = (wordPatterns.length > 0 ? wordPatterns : [typedPattern]).map(
    (pattern) => ({ kind: "typed-pattern" as const, pattern }),
  );
  if (hasWildcard) return [...typed, ...matches];
  return dedupeSuggestions([...matches, ...typed], null);
}

function matchSources(sourceNames: readonly string[], needle: string) {
  if (!needle.endsWith(":")) {
    return sourceNames.filter((name) => name.toLowerCase().includes(needle));
  }
  const sourceQuery = needle.slice(0, -1);
  if (sourceQuery.length === 0) return [];
  const exact = sourceNames.filter(
    (name) => name.toLowerCase() === sourceQuery,
  );
  if (exact.length > 0) return exact;
  return sourceNames.filter((name) =>
    name.toLowerCase().startsWith(sourceQuery),
  );
}

function buildEmptySuggestions<TMeta>(
  sourceNames: readonly string[],
  suggestableItems: readonly GatewayPatternCatalogItem<TMeta>[],
  suggestableVirtualItems: readonly GatewayPatternCatalogVirtualItem[],
  patterns: readonly string[],
  options: GetGatewayPatternSuggestionsOptions,
): GatewayPatternSuggestion<TMeta>[] {
  const suggestions: GatewayPatternSuggestion<TMeta>[] = [
    ...(patterns.length === 0 ? [{ kind: "all" as const, pattern: null }] : []),
    ...sourceNames.map((name) => ({
      kind: "source" as const,
      pattern: `${name}:*`,
    })),
    ...(suggestableVirtualItems.length > 0
      ? [
          {
            kind: "virtual" as const,
            pattern: `${GATEWAY_VIRTUAL_MODEL_PREFIX}*`,
          },
        ]
      : []),
  ];
  if (suggestableItems.length === 0) return suggestions;

  const representatives = pickRepresentativeItems(
    sourceNames,
    suggestableItems,
    options.compareExampleItems,
  );
  const wildcardPrefix = pickWildcardPrefix(
    representatives,
    suggestableItems,
    options.isIgnoredExampleItem,
  );
  if (wildcardPrefix !== null) {
    suggestions.push({ kind: "pattern", pattern: `*:${wildcardPrefix}` });
  }
  const maxExamples = options.maxEmptyExamples ?? DEFAULT_MAX_EMPTY_EXAMPLES;
  for (const item of representatives.slice(0, maxExamples)) {
    suggestions.push({
      kind: "item",
      pattern: item.slug,
      meta: item.meta,
    });
  }
  return suggestions;
}

function buildTypedSyntaxSuggestions<TMeta>(
  term: string,
  prefix: string,
  wordPatterns: readonly string[],
  sources: readonly { pattern: string }[],
  suggestableItems: readonly GatewayPatternCatalogItem<TMeta>[],
  matchingItems: readonly GatewayPatternCatalogItem<TMeta>[],
  activePatterns: readonly string[] | null,
  options: GetGatewayPatternSuggestionsOptions,
): GatewayPatternSuggestion<TMeta>[] {
  const suggestions: GatewayPatternSuggestion<TMeta>[] =
    activePatterns === null
      ? []
      : sources
          .filter(({ pattern }) =>
            wouldExcludeAny(pattern, suggestableItems, activePatterns),
          )
          .map(({ pattern }) => ({
            kind: "source" as const,
            pattern: `${EXCLUDE_PREFIX}${pattern}`,
          }));

  // A single match stays ahead of the word patterns so Enter does not widen it.
  if (sources.length > 0 || matchingItems.length >= 2) {
    suggestions.push(
      ...wordPatterns.map((pattern) => ({ kind: "pattern" as const, pattern })),
    );
  }

  const wildcard = buildTypedWildcard(
    term,
    sources.length > 0,
    matchingItems,
    options,
  );
  if (wildcard === null) return suggestions;

  if (wordPatterns.length === 0) {
    suggestions.push({ kind: "pattern", pattern: `${prefix}${wildcard}` });
  }
  if (
    activePatterns !== null &&
    sources.length === 0 &&
    wouldExcludeAny(wildcard, matchingItems, activePatterns)
  ) {
    suggestions.push({
      kind: "pattern",
      pattern: `${EXCLUDE_PREFIX}${wildcard}`,
    });
  }
  return suggestions;
}

function wouldExcludeAny<TMeta>(
  candidatePattern: string,
  items: readonly GatewayPatternCatalogItem<TMeta>[],
  activePatterns: readonly string[],
) {
  const excludesListedItem = items.some(
    (item) =>
      matchesGatewayPatterns(activePatterns, item.slug) &&
      matchesGatewayPatterns([candidatePattern], item.slug),
  );
  if (excludesListedItem) return true;
  // Unknown-catalog sources have no listed items; check the source wildcard itself.
  if (!candidatePattern.endsWith(":*")) return false;
  const sourceName = candidatePattern.slice(0, -2).toLowerCase();
  const hasListedItems = items.some(
    (item) => toSourceName(item.slug).toLowerCase() === sourceName,
  );
  return (
    !hasListedItems && matchesGatewayPatterns(activePatterns, candidatePattern)
  );
}

function buildTypedWildcard<TMeta>(
  term: string,
  hasSourceMatch: boolean,
  matchingItems: readonly GatewayPatternCatalogItem<TMeta>[],
  options: GetGatewayPatternSuggestionsOptions,
) {
  if (matchingItems.length === 0) return null;
  const colonIndex = term.indexOf(":");
  if (colonIndex === -1) {
    return !hasSourceMatch && matchingItems.length >= 2
      ? toTypedGatewayPattern(term, options)
      : null;
  }

  const lowerTerm = term.toLowerCase();
  const prefixMatches = matchingItems.filter((item) =>
    item.slug.toLowerCase().startsWith(lowerTerm),
  );
  if (prefixMatches.length === 0) return null;

  const sourceName = toSourceName(prefixMatches[0]!.slug);
  const itemPart = term.slice(colonIndex + 1);
  if (itemPart.length === 0) {
    const itemPrefix = pickWildcardPrefix(
      pickRepresentativeItems(
        [sourceName],
        prefixMatches,
        options.compareExampleItems,
      ),
      prefixMatches,
      options.isIgnoredExampleItem,
    );
    return itemPrefix === null ? null : `${sourceName}:${itemPrefix}`;
  }
  if (
    prefixMatches.length >= 2 ||
    prefixMatches[0]!.slug.length > lowerTerm.length
  ) {
    return `${sourceName}:${itemPart}*`;
  }
  return null;
}

function pickRepresentativeItems<TMeta>(
  sourceNames: readonly string[],
  suggestableItems: readonly GatewayPatternCatalogItem<TMeta>[],
  compareItems?: (candidate: string, current: string) => number,
) {
  const bestBySource = new Map<string, GatewayPatternCatalogItem<TMeta>>();
  for (const item of suggestableItems) {
    const source = toSourceName(item.slug);
    const current = bestBySource.get(source);
    if (
      !current ||
      (compareItems && compareItems(item.name, current.name) > 0)
    ) {
      bestBySource.set(source, item);
    }
  }
  return sourceNames.flatMap((name) => {
    const item = bestBySource.get(name);
    return item ? [item] : [];
  });
}

function pickWildcardPrefix<TMeta>(
  preferred: readonly GatewayPatternCatalogItem<TMeta>[],
  fallback: readonly GatewayPatternCatalogItem<TMeta>[],
  isIgnored?: (name: string) => boolean,
) {
  const nonIgnored = isIgnored
    ? fallback.filter((item) => !isIgnored(item.name))
    : fallback;
  return (
    findWildcardPrefix(preferred, false) ??
    findWildcardPrefix(nonIgnored, false) ??
    findWildcardPrefix(preferred, true) ??
    findWildcardPrefix(nonIgnored, true) ??
    findWildcardPrefix(fallback, true)
  );
}

function findWildcardPrefix<TMeta>(
  items: readonly GatewayPatternCatalogItem<TMeta>[],
  allowDotted: boolean,
) {
  for (const item of items) {
    const prefix = toWildcardPrefix(item.name);
    if (prefix !== null && (allowDotted || !prefix.includes("."))) {
      return prefix;
    }
  }
  return null;
}

function toWildcardPrefix(itemName: string) {
  if (!itemName || itemName.includes("*") || /^ft:/i.test(itemName)) {
    return null;
  }
  const match = WILDCARD_PREFIX_RE.exec(itemName);
  return match ? `${match[1]}*` : null;
}

function dedupeSuggestions<TMeta>(
  suggestions: readonly GatewayPatternSuggestion<TMeta>[],
  excludePattern: string | null,
): GatewayPatternSuggestion<TMeta>[] {
  const seen = new Set(
    excludePattern === null ? [] : [excludePattern.toLowerCase()],
  );
  return suggestions.filter((suggestion) => {
    if (suggestion.pattern === null) return true;
    const key = suggestion.pattern.toLowerCase();
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}
