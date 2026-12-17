import { GATEWAY_VIRTUAL_MODEL_PREFIX } from "@/src/features/ai-gateway/constants/gatewayVirtualModels";
import type { GatewayModelPatternSuggestion } from "@/src/features/ai-gateway/types/gatewayModelPatternSuggestion";
import { isGatewayExcludePattern } from "@/src/features/ai-gateway/fns/gatewayPatterns/isGatewayExcludePattern";
import { matchesGatewayPatterns } from "@/src/features/ai-gateway/fns/gatewayPatterns/matchesGatewayPatterns";
import { toTypedGatewayPattern } from "@/src/features/ai-gateway/fns/gatewayPatterns/toTypedGatewayPattern";
import type { GatewayEnabledModel } from "@/src/features/ai-gateway/types/gatewayEnabledModel";
import type {
  GatewayEnabledModels,
  GatewayEnabledVirtualModel,
} from "@/src/features/ai-gateway/types/gatewayEnabledModels";

const EXCLUDE_PREFIX = "-";
const MAX_MODEL_SUGGESTIONS = 50;
const MAX_EMPTY_MODEL_EXAMPLES = 2;
const DATED_MODEL_SUFFIX = /-\d{4}-\d{2}-\d{2}|-\d{8}(?:$|-)|-v\d+(?::\d+)?$/i;
const IGNORED_EXAMPLE_MODEL =
  /^ft:|(?:^|[-_/:.])(embedding|moderation|whisper|tts|dall-e|babbage|davinci|audio|realtime|transcribe|search|image|video|sora)(?:$|[-_/:.])/i;
const WILDCARD_PREFIX_RE = /^([^/]+\/|[^./-]+-|[a-z0-9]+(?:\.[a-z0-9]+)*\.)/i;

const toConnectionName = (slug: string) => slug.split(":")[0];

/**
 * Without a query: "All models" (only while no pattern is set, so
 * Enter can't clear the patterns), one `connection:*` per connection,
 * an example wildcard pattern, and up to two specific models from the
 * available catalog; with only `-`, one `-connection:*` per connection.
 * With a query: matching connections, wildcard/exclude pattern variants for
 * the matching models, then matching models and the query as a pattern
 * (see toTypedGatewayPattern). A query of `*` maps to the "All models"
 * option instead of a raw `*` pattern; a query with another wildcard is offered
 * first so Enter adds it as typed. Models the current exclude patterns remove
 * are not suggested, nor are connections without any other model. A connection
 * whose catalog is unknown is suggested unless an exclude covers all of it.
 */
export function getGatewayModelPatternSuggestions(
  query: string,
  enabledModels: GatewayEnabledModels,
  patterns: readonly string[],
  options?: { allowAllModelsWhenNonEmpty?: boolean },
): GatewayModelPatternSuggestion[] {
  const canSuggestAllModels =
    patterns.length === 0 || (options?.allowAllModelsWhenNonEmpty ?? false);
  const excludes = patterns.filter(isGatewayExcludePattern);
  const suggestableModels = enabledModels.models.filter((model) =>
    matchesGatewayPatterns(excludes, model.slug),
  );
  const suggestableVirtualModels = (enabledModels.virtualModels ?? []).filter(
    (virtualModel) => matchesGatewayPatterns(excludes, virtualModel.fullSlug),
  );
  const modelConnectionNames = new Set(
    suggestableModels.map((model) => toConnectionName(model.slug)),
  );
  const connectionNames = enabledModels.connections
    .filter((connection) =>
      connection.isCatalogUnknown
        ? matchesGatewayPatterns(excludes, `${connection.name}:*`)
        : modelConnectionNames.has(connection.name),
    )
    .map((connection) => connection.name);
  const trimmed = query.trim();
  if (!trimmed) {
    return buildEmptySuggestions(
      connectionNames,
      suggestableModels,
      suggestableVirtualModels,
      patterns,
    );
  }

  const prefix = trimmed.startsWith(EXCLUDE_PREFIX) ? EXCLUDE_PREFIX : "";
  const term = trimmed.slice(prefix.length);
  if (!term) {
    return [
      ...connectionNames.map((name) => ({
        kind: "connection" as const,
        pattern: `${prefix}${name}:*`,
      })),
      ...(suggestableVirtualModels.length > 0
        ? [
            {
              kind: "virtual-model" as const,
              pattern: `${prefix}${GATEWAY_VIRTUAL_MODEL_PREFIX}*`,
            },
          ]
        : []),
    ];
  }
  const typedPattern = toTypedGatewayPattern(trimmed);
  if (typedPattern === null) return [];
  if (typedPattern === "*" && canSuggestAllModels) {
    return [{ kind: "all-models" as const, pattern: null }];
  }

  const needle = term.toLowerCase();
  const hasWildcard = term.includes("*");
  const allModelsMatch =
    canSuggestAllModels &&
    !prefix &&
    needle.length >= 2 &&
    "all models".startsWith(needle)
      ? [{ kind: "all-models" as const, pattern: null }]
      : [];
  const connections = matchConnections(connectionNames, needle).map((name) => ({
    kind: "connection" as const,
    pattern: `${prefix}${name}:*`,
  }));
  const virtualModelPrefixMatches =
    suggestableVirtualModels.length > 0 &&
    needle.length >= 2 &&
    GATEWAY_VIRTUAL_MODEL_PREFIX.startsWith(needle)
      ? [
          {
            kind: "virtual-model" as const,
            pattern: `${prefix}${GATEWAY_VIRTUAL_MODEL_PREFIX}*`,
          },
        ]
      : [];
  const matchingVirtualModels = suggestableVirtualModels
    .filter(
      (virtualModel) =>
        virtualModel.fullSlug.toLowerCase().includes(needle) ||
        virtualModel.slug.toLowerCase().includes(needle),
    )
    .slice(0, MAX_MODEL_SUGGESTIONS)
    .map((virtualModel) => ({
      kind: "virtual-model" as const,
      pattern: `${prefix}${virtualModel.fullSlug}`,
    }));
  const matchingModels = suggestableModels.filter((model) =>
    model.slug.toLowerCase().includes(needle),
  );
  const toModelSuggestion = (model: GatewayEnabledModel) => ({
    kind: "model" as const,
    pattern: `${prefix}${model.slug}`,
    provider: model.provider,
  });
  const exactModels = matchingModels
    .filter(
      (model) =>
        model.slug.toLowerCase() === needle ||
        (!needle.includes(":") && model.model.toLowerCase() === needle),
    )
    .map(toModelSuggestion);
  const queryPatterns = hasWildcard
    ? []
    : buildTypedSyntaxSuggestions(
        term,
        prefix,
        connections,
        suggestableModels,
        matchingModels,
        !prefix && patterns.some((p) => !isGatewayExcludePattern(p))
          ? patterns
          : null,
      );
  const models = matchingModels
    .slice(0, MAX_MODEL_SUGGESTIONS)
    .map(toModelSuggestion);

  const matches = dedupeSuggestions(
    [
      ...allModelsMatch,
      ...connections,
      ...virtualModelPrefixMatches,
      ...matchingVirtualModels,
      ...exactModels,
      ...queryPatterns,
      ...models,
    ],
    hasWildcard ? typedPattern : null,
  );
  if (term.endsWith(":") && matches.length > 0) {
    return matches;
  }
  const typed = { kind: "typed-pattern" as const, pattern: typedPattern };
  if (hasWildcard) return [typed, ...matches];
  const hasTyped = matches.some(
    (s) => s.pattern?.toLowerCase() === typedPattern.toLowerCase(),
  );
  return hasTyped ? matches : [...matches, typed];
}

function matchConnections(connectionNames: readonly string[], needle: string) {
  if (!needle.endsWith(":")) {
    return connectionNames.filter((name) =>
      name.toLowerCase().includes(needle),
    );
  }
  const connectionQuery = needle.slice(0, -1);
  if (connectionQuery.length === 0) return [];
  const exact = connectionNames.filter(
    (name) => name.toLowerCase() === connectionQuery,
  );
  if (exact.length > 0) return exact;
  return connectionNames.filter((name) =>
    name.toLowerCase().startsWith(connectionQuery),
  );
}

function buildEmptySuggestions(
  connectionNames: readonly string[],
  suggestableModels: readonly GatewayEnabledModel[],
  suggestableVirtualModels: readonly GatewayEnabledVirtualModel[],
  patterns: readonly string[],
): GatewayModelPatternSuggestion[] {
  const suggestions: GatewayModelPatternSuggestion[] = [
    ...(patterns.length === 0
      ? [{ kind: "all-models" as const, pattern: null }]
      : []),
    ...connectionNames.map((name) => ({
      kind: "connection" as const,
      pattern: `${name}:*`,
    })),
    ...(suggestableVirtualModels.length > 0
      ? [
          {
            kind: "virtual-model" as const,
            pattern: `${GATEWAY_VIRTUAL_MODEL_PREFIX}*`,
          },
        ]
      : []),
  ];
  if (suggestableModels.length === 0) return suggestions;

  const representatives = pickRepresentativeModels(
    connectionNames,
    suggestableModels,
  );
  const wildcardPrefix = pickWildcardPrefix(representatives, suggestableModels);
  if (wildcardPrefix !== null) {
    suggestions.push({ kind: "pattern", pattern: `*:${wildcardPrefix}` });
  }
  for (const model of representatives.slice(0, MAX_EMPTY_MODEL_EXAMPLES)) {
    suggestions.push({
      kind: "model",
      pattern: model.slug,
      provider: model.provider,
    });
  }
  return suggestions;
}

function buildTypedSyntaxSuggestions(
  term: string,
  prefix: string,
  connections: readonly { pattern: string }[],
  suggestableModels: readonly GatewayEnabledModel[],
  matchingModels: readonly GatewayEnabledModel[],
  activePatterns: readonly string[] | null,
): GatewayModelPatternSuggestion[] {
  const suggestions: GatewayModelPatternSuggestion[] =
    activePatterns === null
      ? []
      : connections
          .filter(({ pattern }) =>
            wouldExcludeAny(pattern, suggestableModels, activePatterns),
          )
          .map(({ pattern }) => ({
            kind: "connection" as const,
            pattern: `${EXCLUDE_PREFIX}${pattern}`,
          }));

  const wildcard = buildTypedWildcard(
    term,
    connections.length > 0,
    matchingModels,
  );
  if (wildcard === null) return suggestions;

  suggestions.push({ kind: "pattern", pattern: `${prefix}${wildcard}` });
  if (
    activePatterns !== null &&
    connections.length === 0 &&
    wouldExcludeAny(wildcard, matchingModels, activePatterns)
  ) {
    suggestions.push({
      kind: "pattern",
      pattern: `${EXCLUDE_PREFIX}${wildcard}`,
    });
  }
  return suggestions;
}

function wouldExcludeAny(
  candidatePattern: string,
  models: readonly GatewayEnabledModel[],
  activePatterns: readonly string[],
) {
  const excludesListedModel = models.some(
    (model) =>
      matchesGatewayPatterns(activePatterns, model.slug) &&
      matchesGatewayPatterns([candidatePattern], model.slug),
  );
  if (excludesListedModel) return true;
  // Unknown-catalog connections have no listed models; check the connection wildcard itself.
  if (!candidatePattern.endsWith(":*")) return false;
  const connectionName = candidatePattern.slice(0, -2).toLowerCase();
  const hasListedModels = models.some(
    (model) => toConnectionName(model.slug).toLowerCase() === connectionName,
  );
  return (
    !hasListedModels && matchesGatewayPatterns(activePatterns, candidatePattern)
  );
}

function buildTypedWildcard(
  term: string,
  hasConnectionMatch: boolean,
  matchingModels: readonly GatewayEnabledModel[],
) {
  if (matchingModels.length === 0) return null;
  const colonIndex = term.indexOf(":");
  if (colonIndex === -1) {
    return !hasConnectionMatch && matchingModels.length >= 2
      ? `*${term}*`
      : null;
  }

  const lowerTerm = term.toLowerCase();
  const prefixMatches = matchingModels.filter((model) =>
    model.slug.toLowerCase().startsWith(lowerTerm),
  );
  if (prefixMatches.length === 0) return null;

  const connectionName = toConnectionName(prefixMatches[0]!.slug);
  const modelPart = term.slice(colonIndex + 1);
  if (modelPart.length === 0) {
    const modelPrefix = pickWildcardPrefix(
      pickRepresentativeModels([connectionName], prefixMatches),
      prefixMatches,
    );
    return modelPrefix === null ? null : `${connectionName}:${modelPrefix}`;
  }
  if (
    prefixMatches.length >= 2 ||
    prefixMatches[0]!.slug.length > lowerTerm.length
  ) {
    return `${connectionName}:${modelPart}*`;
  }
  return null;
}

function pickRepresentativeModels(
  connectionNames: readonly string[],
  suggestableModels: readonly GatewayEnabledModel[],
) {
  const bestByConnection = new Map<string, GatewayEnabledModel>();
  for (const model of suggestableModels) {
    const connection = toConnectionName(model.slug);
    const current = bestByConnection.get(connection);
    if (!current || compareExampleModels(model.model, current.model) > 0) {
      bestByConnection.set(connection, model);
    }
  }
  return connectionNames.flatMap((name) => {
    const model = bestByConnection.get(name);
    return model ? [model] : [];
  });
}

function compareExampleModels(candidate: string, current: string) {
  const rank = (id: string) => {
    if (IGNORED_EXAMPLE_MODEL.test(id)) return 0;
    return DATED_MODEL_SUFFIX.test(id) ? 1 : 2;
  };
  const rankDiff = rank(candidate) - rank(current);
  return rankDiff !== 0 ? rankDiff : current.length - candidate.length;
}

function pickWildcardPrefix(
  preferred: readonly GatewayEnabledModel[],
  fallback: readonly GatewayEnabledModel[] = [],
) {
  const nonIgnored = fallback.filter(
    (model) => !IGNORED_EXAMPLE_MODEL.test(model.model),
  );
  return (
    findWildcardPrefix(preferred, false) ??
    findWildcardPrefix(nonIgnored, false) ??
    findWildcardPrefix(preferred, true) ??
    findWildcardPrefix(nonIgnored, true) ??
    findWildcardPrefix(fallback, true)
  );
}

function findWildcardPrefix(
  models: readonly GatewayEnabledModel[],
  allowDotted: boolean,
) {
  for (const model of models) {
    const prefix = toWildcardPrefix(model.model);
    if (prefix !== null && (allowDotted || !prefix.includes("."))) {
      return prefix;
    }
  }
  return null;
}

function toWildcardPrefix(modelId: string) {
  if (!modelId || modelId.includes("*") || /^ft:/i.test(modelId)) return null;
  const match = WILDCARD_PREFIX_RE.exec(modelId);
  return match ? `${match[1]}*` : null;
}

function dedupeSuggestions(
  suggestions: readonly GatewayModelPatternSuggestion[],
  excludePattern: string | null,
) {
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
