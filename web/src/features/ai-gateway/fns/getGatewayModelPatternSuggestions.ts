import type { GatewayModelPatternSuggestion } from "@/src/features/ai-gateway/types/gatewayModelPatternSuggestion";
import {
  isGatewayModelExcludePattern,
  matchesGatewayModelPatterns,
  toTypedGatewayModelPattern,
} from "@/src/features/ai-gateway/fns/gatewayModelPatterns";
import type { GatewayEnabledModel } from "@/src/features/ai-gateway/types/gatewayEnabledModel";
import type { GatewayEnabledModels } from "@/src/features/ai-gateway/types/gatewayEnabledModels";

const EXCLUDE_PREFIX = "-";
const MAX_MODEL_SUGGESTIONS = 50;
const MAX_EMPTY_MODEL_EXAMPLES = 2;
const DATED_MODEL_SUFFIX = /-\d{4}-\d{2}-\d{2}|-\d{8}(?:$|-)|-v\d+(?::\d+)?$/i;
const IGNORED_EXAMPLE_MODEL =
  /^ft:|(?:^|[-_/:.])(embedding|moderation|whisper|tts|dall-e|babbage|davinci|audio|realtime|transcribe|search|image|video|sora)(?:$|[-_/:.])/i;
const DOT_NAMESPACE_CHAR = /\.[a-z]/i;

const toConnectionName = (slug: string) => slug.split(":")[0];

/**
 * Without a query: "All models" (only while no pattern is set, so
 * Enter can't clear the patterns), one `connection:*` per connection,
 * an example wildcard pattern, and up to two specific models from the
 * available catalog; with only `-`, one `-connection:*` per connection.
 * With a query: matching connections, wildcard/exclude pattern variants for
 * the matching models, then matching models and the query as a pattern
 * (see toTypedGatewayModelPattern). A query of `*` maps to the "All models"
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
  const excludes = patterns.filter(isGatewayModelExcludePattern);
  const suggestableModels = enabledModels.models.filter((model) =>
    matchesGatewayModelPatterns(excludes, model.slug),
  );
  const modelConnectionNames = new Set(
    suggestableModels.map((model) => toConnectionName(model.slug)),
  );
  const connectionNames = enabledModels.connections
    .filter((connection) =>
      connection.isCatalogUnknown
        ? matchesGatewayModelPatterns(excludes, `${connection.name}:*`)
        : modelConnectionNames.has(connection.name),
    )
    .map((connection) => connection.name);
  const trimmed = query.trim();
  if (!trimmed) {
    return buildEmptyQuerySuggestions(
      connectionNames,
      suggestableModels,
      patterns,
    );
  }

  const prefix = trimmed.startsWith(EXCLUDE_PREFIX) ? EXCLUDE_PREFIX : "";
  const term = trimmed.slice(prefix.length);
  if (!term) {
    return connectionNames.map((name) => ({
      kind: "connection" as const,
      pattern: `${prefix}${name}:*`,
    }));
  }
  const typedPattern = toTypedGatewayModelPattern(trimmed);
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
  const connections = connectionNames
    .filter((name) =>
      needle.endsWith(":")
        ? `${name.toLowerCase()}:` === needle
        : name.toLowerCase().includes(needle),
    )
    .map((name) => ({
      kind: "connection" as const,
      pattern: `${prefix}${name}:*`,
    }));
  const matchingModels = suggestableModels.filter((model) =>
    model.slug.toLowerCase().includes(needle),
  );
  const queryPatterns = hasWildcard
    ? []
    : buildQueryPatternSuggestions({
        term,
        prefix,
        connections,
        matchingModels,
        includeExcludeVariants:
          !prefix &&
          patterns.some((pattern) => !isGatewayModelExcludePattern(pattern)),
      });
  const models = matchingModels
    .slice(0, MAX_MODEL_SUGGESTIONS)
    .map((model) => ({
      kind: "model" as const,
      pattern: `${prefix}${model.slug}`,
      provider: model.provider,
    }));

  const showTypedPattern = !term.endsWith(":");
  const matches = [
    ...allModelsMatch,
    ...connections,
    ...queryPatterns,
    ...models,
  ];
  const seen = new Set<string>();
  const uniqueMatches = matches.filter((suggestion) => {
    if (suggestion.pattern === null) return true;
    const key = suggestion.pattern.toLowerCase();
    if (hasWildcard && key === typedPattern.toLowerCase()) return false;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  if (!showTypedPattern) return uniqueMatches;
  const typed = { kind: "typed-pattern" as const, pattern: typedPattern };
  if (hasWildcard) return [typed, ...uniqueMatches];
  return seen.has(typedPattern.toLowerCase())
    ? uniqueMatches
    : [...uniqueMatches, typed];
}

function buildQueryPatternSuggestions({
  term,
  prefix,
  connections,
  matchingModels,
  includeExcludeVariants,
}: {
  term: string;
  prefix: string;
  connections: readonly Extract<
    GatewayModelPatternSuggestion,
    { kind: "connection" }
  >[];
  matchingModels: readonly GatewayEnabledModel[];
  includeExcludeVariants: boolean;
}): GatewayModelPatternSuggestion[] {
  const suggestions: GatewayModelPatternSuggestion[] = [];

  if (includeExcludeVariants) {
    for (const connection of connections) {
      suggestions.push({
        kind: "connection",
        pattern: `${EXCLUDE_PREFIX}${connection.pattern}`,
      });
    }
  }

  const wildcardPattern = buildTypedWildcardPattern(
    term,
    connections.length > 0,
    matchingModels,
  );
  if (wildcardPattern !== null) {
    suggestions.push({
      kind: "pattern",
      pattern: `${prefix}${wildcardPattern}`,
    });
    if (includeExcludeVariants && connections.length === 0) {
      suggestions.push({
        kind: "pattern",
        pattern: `${EXCLUDE_PREFIX}${wildcardPattern}`,
      });
    }
  }

  return suggestions;
}

function buildTypedWildcardPattern(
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
    const modelPrefix = pickDominantWildcardPrefix(prefixMatches);
    return modelPrefix === null ? null : `${connectionName}:${modelPrefix}`;
  }

  if (
    prefixMatches.length >= 2 ||
    (prefixMatches.length === 1 &&
      prefixMatches[0]!.slug.length > lowerTerm.length)
  ) {
    return `${connectionName}:${modelPart}*`;
  }
  return null;
}

function buildEmptyQuerySuggestions(
  connectionNames: readonly string[],
  suggestableModels: readonly GatewayEnabledModel[],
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
  ];
  if (suggestableModels.length === 0) return suggestions;

  const wildcardPrefix = pickDominantWildcardPrefix(suggestableModels);
  if (wildcardPrefix !== null) {
    suggestions.push({ kind: "pattern", pattern: `*:${wildcardPrefix}` });
  }
  suggestions.push(
    ...pickEmptyModelExamples(connectionNames, suggestableModels),
  );
  return suggestions;
}

function pickDominantWildcardPrefix(
  suggestableModels: readonly GatewayEnabledModel[],
) {
  const primary = suggestableModels.filter(
    (model) => !IGNORED_EXAMPLE_MODEL.test(model.model),
  );
  const candidates = primary.length > 0 ? primary : suggestableModels;
  const groups = new Map<string, WildcardGroup>();

  for (const model of candidates) {
    const prefix = toWildcardPrefix(model.model);
    if (prefix === null) continue;
    const key = prefix.toLowerCase();
    const connection = toConnectionName(model.slug);
    const existing = groups.get(key);
    if (existing) {
      existing.count += 1;
      existing.connections.add(connection);
    } else {
      groups.set(key, {
        prefix,
        count: 1,
        connections: new Set([connection]),
        direct: !prefix.includes("."),
      });
    }
  }

  let best: WildcardGroup | null = null;
  for (const entry of groups.values()) {
    if (best === null || isBetterWildcardGroup(entry, best)) {
      best = entry;
    }
  }
  return best?.prefix ?? null;
}

function isBetterWildcardGroup(
  candidate: WildcardGroup,
  current: WildcardGroup,
) {
  if (candidate.direct !== current.direct) return candidate.direct;
  if (candidate.connections.size !== current.connections.size) {
    return candidate.connections.size > current.connections.size;
  }
  return candidate.count > current.count;
}

function toWildcardPrefix(modelId: string) {
  if (modelId.length === 0 || modelId.includes("*") || /^ft:/i.test(modelId)) {
    return null;
  }
  const slashIndex = modelId.indexOf("/");
  if (slashIndex > 0) return `${modelId.slice(0, slashIndex + 1)}*`;

  const dashIndex = modelId.indexOf("-");
  const head = dashIndex === -1 ? modelId : modelId.slice(0, dashIndex);
  if (DOT_NAMESPACE_CHAR.test(head)) {
    const lastDot = head.lastIndexOf(".");
    return lastDot > 0 ? `${head.slice(0, lastDot + 1)}*` : null;
  }
  if (dashIndex > 0) return `${head}-*`;

  const dotIndex = modelId.indexOf(".");
  return dotIndex > 0 ? `${modelId.slice(0, dotIndex)}*` : null;
}

function pickEmptyModelExamples(
  connectionNames: readonly string[],
  suggestableModels: readonly GatewayEnabledModel[],
): Extract<GatewayModelPatternSuggestion, { kind: "model" }>[] {
  const bestByConnection = new Map<string, GatewayEnabledModel>();
  for (const model of suggestableModels) {
    const connection = toConnectionName(model.slug);
    const current = bestByConnection.get(connection);
    if (!current || isPreferredExampleModel(model.model, current.model)) {
      bestByConnection.set(connection, model);
    }
  }

  const examples: Extract<GatewayModelPatternSuggestion, { kind: "model" }>[] =
    [];
  for (const name of connectionNames) {
    const model = bestByConnection.get(name);
    if (!model) continue;
    examples.push({
      kind: "model",
      pattern: model.slug,
      provider: model.provider,
    });
    if (examples.length >= MAX_EMPTY_MODEL_EXAMPLES) break;
  }
  return examples;
}

function isPreferredExampleModel(candidate: string, current: string) {
  const candidateRank = exampleModelRank(candidate);
  const currentRank = exampleModelRank(current);
  if (candidateRank !== currentRank) return candidateRank > currentRank;
  return candidate.length < current.length;
}

function exampleModelRank(modelId: string) {
  if (IGNORED_EXAMPLE_MODEL.test(modelId)) return 0;
  return DATED_MODEL_SUFFIX.test(modelId) ? 1 : 2;
}

type WildcardGroup = {
  prefix: string;
  count: number;
  connections: Set<string>;
  direct: boolean;
};
