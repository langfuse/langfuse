import type { GatewayModelPatternSuggestion } from "@/src/features/ai-gateway/types/gatewayModelPatternSuggestion";
import {
  isGatewayModelExcludePattern,
  matchesGatewayModelPatterns,
  toTypedGatewayModelPattern,
} from "@/src/features/ai-gateway/fns/gatewayModelPatterns";
import { matchesGatewayGlob } from "@/src/features/ai-gateway/fns/matchesGatewayGlob";
import type { GatewayEnabledModel } from "@/src/features/ai-gateway/types/gatewayEnabledModel";
import type { GatewayEnabledModels } from "@/src/features/ai-gateway/types/gatewayEnabledModels";

const EXCLUDE_PREFIX = "-";
const MAX_MODEL_SUGGESTIONS = 50;
const MAX_EMPTY_MODEL_EXAMPLES = 2;
const DATED_MODEL_SUFFIX = /-\d{4}-\d{2}-\d{2}|-\d{8}(?:$|-)|-v\d+(?::\d+)?$/i;
const SPECIALIZED_MODEL =
  /(?:^|[-_/:.])(embedding|moderation|whisper|tts|dall-e|babbage|davinci|audio|realtime|transcribe|search|image|video|sora)(?:$|[-_/:.])/i;
const DOT_NAMESPACE_CHAR = /\.[a-z]/i;
const FINE_TUNED_PREFIX = /^ft:/i;

const toConnectionName = (slug: string) => slug.split(":")[0];

/**
 * Without a query: "All models" (only while no pattern is set, so
 * Enter can't clear the patterns), one `connection:*` per connection,
 * example wildcard patterns, and a couple of specific models from the
 * available catalog; with only `-`, one `-connection:*` per connection.
 * With a query: matching connections and models, then the query as a pattern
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
    .filter((name) => name.toLowerCase().includes(needle))
    .map((name) => ({
      kind: "connection" as const,
      pattern: `${prefix}${name}:*`,
    }));
  const models = suggestableModels
    .filter((model) => model.slug.toLowerCase().includes(needle))
    .slice(0, MAX_MODEL_SUGGESTIONS)
    .map((model) => ({
      kind: "model" as const,
      pattern: `${prefix}${model.slug}`,
      provider: model.provider,
    }));

  const matches = [...allModelsMatch, ...connections, ...models].filter(
    (suggestion) => suggestion.pattern !== typedPattern,
  );
  const typed = { kind: "typed-pattern" as const, pattern: typedPattern };
  return hasWildcard ? [typed, ...matches] : [...matches, typed];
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

  const seenPatterns = new Set(
    suggestions.flatMap((suggestion) =>
      suggestion.pattern === null ? [] : [suggestion.pattern.toLowerCase()],
    ),
  );
  const wildcardSuggestions = pickEmptyWildcardSuggestions(
    connectionNames,
    suggestableModels,
  );
  const modelSuggestions = pickEmptyModelSuggestions(
    connectionNames,
    suggestableModels,
  );

  for (const suggestion of [...wildcardSuggestions, ...modelSuggestions]) {
    const key = suggestion.pattern.toLowerCase();
    if (seenPatterns.has(key)) continue;
    seenPatterns.add(key);
    suggestions.push(suggestion);
  }
  return suggestions;
}

function pickEmptyWildcardSuggestions(
  connectionNames: readonly string[],
  suggestableModels: readonly GatewayEnabledModel[],
) {
  const lowerModels: LowerModelEntry[] = suggestableModels.map((model) => ({
    slug: model.slug.toLowerCase(),
    connection: toConnectionName(model.slug),
  }));
  const bareOrDotBases = buildBareOrDotBases(suggestableModels);
  const representativeModels = suggestableModels.filter(isRepresentativeModel);
  const sourceModels =
    representativeModels.length > 0 ? representativeModels : suggestableModels;

  const crossWildcard = pickCrossConnectionWildcard(
    sourceModels,
    lowerModels,
    bareOrDotBases,
  );
  const connectionWildcard = pickConnectionScopedWildcard(
    connectionNames,
    sourceModels,
    lowerModels,
    bareOrDotBases,
    crossWildcard,
  );

  const results: Extract<GatewayModelPatternSuggestion, { kind: "pattern" }>[] =
    [];
  if (crossWildcard !== null) {
    results.push({ kind: "pattern", pattern: crossWildcard.pattern });
  }
  if (connectionWildcard !== null) {
    results.push({ kind: "pattern", pattern: connectionWildcard });
  }
  return results;
}

function pickCrossConnectionWildcard(
  sourceModels: readonly GatewayEnabledModel[],
  lowerModels: readonly LowerModelEntry[],
  bareOrDotBases: ReadonlySet<string>,
): CrossWildcardMatch | null {
  const prefixes = collectPrefixes(sourceModels, bareOrDotBases);
  let best: CrossWildcardCandidate | null = null;

  for (const candidate of prefixes) {
    const pattern = `*:${candidate.prefix}`;
    const lowerPattern = pattern.toLowerCase();
    const matchedSlugs = new Set<string>();
    const matchedConnections = new Set<string>();
    for (const entry of lowerModels) {
      if (matchesGatewayGlob(lowerPattern, entry.slug)) {
        matchedSlugs.add(entry.slug);
        matchedConnections.add(entry.connection);
      }
    }
    if (matchedSlugs.size === 0) continue;

    const evaluated: CrossWildcardCandidate = {
      pattern,
      prefix: candidate.prefix,
      tier: candidate.tier,
      matchedCount: matchedSlugs.size,
      matchedSlugs,
      matchedConnectionCount: matchedConnections.size,
      isProperSubset: matchedSlugs.size < lowerModels.length,
      soleConnection:
        matchedConnections.size === 1
          ? ([...matchedConnections][0] ?? null)
          : null,
    };
    if (best === null || isBetterCrossWildcard(evaluated, best)) {
      best = evaluated;
    }
  }

  return best === null
    ? null
    : {
        pattern: best.pattern,
        prefix: best.prefix,
        soleConnection: best.soleConnection,
        matchedSlugs: best.matchedSlugs,
      };
}

function pickConnectionScopedWildcard(
  connectionNames: readonly string[],
  sourceModels: readonly GatewayEnabledModel[],
  lowerModels: readonly LowerModelEntry[],
  bareOrDotBases: ReadonlySet<string>,
  crossWildcard: CrossWildcardMatch | null,
) {
  const lowerModelsByConnection = groupByConnection(
    lowerModels,
    (entry) => entry.connection,
  );
  const sourceModelsByConnection = groupByConnection(sourceModels, (model) =>
    toConnectionName(model.slug),
  );
  const excludedPrefix = crossWildcard?.prefix.toLowerCase() ?? null;
  let best: ConnectionWildcardCandidate | null = null;

  for (const connectionName of connectionNames) {
    const connectionLowerModels =
      lowerModelsByConnection.get(connectionName) ?? [];
    // A strict subset matching at least two models requires at least three models.
    if (connectionLowerModels.length < 3) continue;
    const connectionSourceModels =
      sourceModelsByConnection.get(connectionName) ?? [];
    if (connectionSourceModels.length === 0) continue;

    const prefixes = collectPrefixes(connectionSourceModels, bareOrDotBases);
    for (const candidate of prefixes) {
      if (candidate.prefix.startsWith("*")) continue;
      if (candidate.prefix.toLowerCase() === excludedPrefix) continue;

      const pattern = `${connectionName}:${candidate.prefix}`;
      const lowerPattern = pattern.toLowerCase();
      const matchedSlugs = new Set<string>();
      for (const entry of connectionLowerModels) {
        if (matchesGatewayGlob(lowerPattern, entry.slug)) {
          matchedSlugs.add(entry.slug);
        }
      }
      if (
        matchedSlugs.size < 2 ||
        matchedSlugs.size >= connectionLowerModels.length
      ) {
        continue;
      }
      if (hasSameSlugSet(matchedSlugs, crossWildcard?.matchedSlugs)) continue;

      const evaluated: ConnectionWildcardCandidate = {
        pattern,
        tier: candidate.tier,
        matchedCount: matchedSlugs.size,
        isDifferentConnection:
          crossWildcard?.soleConnection !== null &&
          crossWildcard?.soleConnection !== connectionName,
      };
      if (best === null || isBetterConnectionWildcard(evaluated, best)) {
        best = evaluated;
      }
    }
  }

  return best?.pattern ?? null;
}

function pickEmptyModelSuggestions(
  connectionNames: readonly string[],
  suggestableModels: readonly GatewayEnabledModel[],
) {
  const modelsByConnection = groupByConnection(suggestableModels, (model) =>
    toConnectionName(model.slug),
  );
  const results: Extract<GatewayModelPatternSuggestion, { kind: "model" }>[] =
    [];

  for (const connectionName of connectionNames) {
    if (results.length >= MAX_EMPTY_MODEL_EXAMPLES) break;
    const connectionModels = modelsByConnection.get(connectionName);
    if (!connectionModels || connectionModels.length === 0) continue;
    const best = pickRepresentativeModel(connectionModels);
    results.push({
      kind: "model",
      pattern: best.slug,
      provider: best.provider,
    });
  }
  return results;
}

function pickRepresentativeModel(models: readonly GatewayEnabledModel[]) {
  const familyCounts = new Map<string, number>();
  for (const model of models) {
    const family = toModelFamilyKey(model.model);
    if (family === null) continue;
    familyCounts.set(family, (familyCounts.get(family) ?? 0) + 1);
  }

  let best = models[0]!;
  let bestScore = scoreRepresentativeModel(best, familyCounts);
  for (let index = 1; index < models.length; index += 1) {
    const candidate = models[index]!;
    const candidateScore = scoreRepresentativeModel(candidate, familyCounts);
    if (isHigherScore(candidateScore, bestScore)) {
      best = candidate;
      bestScore = candidateScore;
    }
  }
  return best;
}

function scoreRepresentativeModel(
  model: GatewayEnabledModel,
  familyCounts: ReadonlyMap<string, number>,
): readonly number[] {
  const family = toModelFamilyKey(model.model);
  const hasMultiModelFamily =
    family !== null && (familyCounts.get(family) ?? 0) >= 2;
  return [
    isRepresentativeModel(model) ? 1 : 0,
    DATED_MODEL_SUFFIX.test(model.model) ? 0 : 1,
    hasMultiModelFamily ? 1 : 0,
    -model.model.length,
  ];
}

function collectPrefixes(
  models: readonly GatewayEnabledModel[],
  bareOrDotBases: ReadonlySet<string>,
) {
  const byLowerPrefix = new Map<string, PrefixCandidate>();
  for (const model of models) {
    for (const candidate of extractModelPrefixes(model.model, bareOrDotBases)) {
      const key = candidate.prefix.toLowerCase();
      const existing = byLowerPrefix.get(key);
      if (!existing || candidate.tier < existing.tier) {
        byLowerPrefix.set(key, candidate);
      }
    }
  }
  return [...byLowerPrefix.values()];
}

function extractModelPrefixes(
  modelId: string,
  bareOrDotBases: ReadonlySet<string>,
): PrefixCandidate[] {
  if (modelId.length === 0 || modelId.includes("*")) return [];
  if (FINE_TUNED_PREFIX.test(modelId)) return [];

  const slashIndex = modelId.indexOf("/");
  if (slashIndex > 0) {
    const results: PrefixCandidate[] = [
      { prefix: `${modelId.slice(0, slashIndex + 1)}*`, tier: 0 },
    ];
    const afterSlash = modelId.slice(slashIndex + 1);
    const dashIndex = afterSlash.indexOf("-");
    if (dashIndex > 0) {
      results.push({
        prefix: `*${afterSlash.slice(0, dashIndex)}-*`,
        tier: 2,
      });
    }
    return results;
  }

  const firstDash = modelId.indexOf("-");
  const head = firstDash === -1 ? modelId : modelId.slice(0, firstDash);
  if (DOT_NAMESPACE_CHAR.test(head)) {
    const lastDot = head.lastIndexOf(".");
    if (lastDot <= 0) return [];
    const results: PrefixCandidate[] = [
      { prefix: `${head.slice(0, lastDot + 1)}*`, tier: 2 },
    ];
    if (firstDash !== -1 && lastDot + 1 < head.length) {
      results.push({
        prefix: `*${head.slice(lastDot + 1)}-*`,
        tier: 2,
      });
    }
    return results;
  }

  if (firstDash > 0) {
    const parts = modelId.split("-");
    const first = parts[0] ?? "";
    const second = parts[1] ?? "";
    const results: PrefixCandidate[] = [
      { prefix: formatWildcardPrefix(first, bareOrDotBases), tier: 0 },
    ];
    if (second.length > 0) {
      results.push({
        prefix: formatWildcardPrefix(`${first}-${second}`, bareOrDotBases),
        tier: 1,
      });
    }
    return results;
  }

  const dotIndex = modelId.indexOf(".");
  if (dotIndex > 0) {
    return [{ prefix: `${modelId.slice(0, dotIndex)}*`, tier: 0 }];
  }

  return [];
}

function formatWildcardPrefix(
  base: string,
  bareOrDotBases: ReadonlySet<string>,
) {
  return bareOrDotBases.has(base.toLowerCase()) ? `${base}*` : `${base}-*`;
}

function buildBareOrDotBases(models: readonly GatewayEnabledModel[]) {
  const bases = new Set<string>();
  for (const model of models) {
    const lower = model.model.toLowerCase();
    bases.add(lower);
    const dotIndex = lower.indexOf(".");
    if (dotIndex > 0) bases.add(lower.slice(0, dotIndex));
  }
  return bases;
}

function toModelFamilyKey(modelId: string) {
  const dashIndex = modelId.indexOf("-");
  if (dashIndex <= 0) return null;
  const head = modelId.slice(0, dashIndex);
  if (head.includes("/") || DOT_NAMESPACE_CHAR.test(head)) return null;
  return head.toLowerCase();
}

function isRepresentativeModel(model: GatewayEnabledModel) {
  return (
    !FINE_TUNED_PREFIX.test(model.model) && !SPECIALIZED_MODEL.test(model.model)
  );
}

function isBetterCrossWildcard(
  candidate: CrossWildcardCandidate,
  current: CrossWildcardCandidate,
) {
  return isHigherScore(
    [
      candidate.tier < 2 ? 1 : 0,
      candidate.matchedConnectionCount >= 2 ? 1 : 0,
      candidate.isProperSubset ? 1 : 0,
      candidate.matchedCount >= 2 ? 1 : 0,
      -candidate.tier,
      candidate.matchedCount,
    ],
    [
      current.tier < 2 ? 1 : 0,
      current.matchedConnectionCount >= 2 ? 1 : 0,
      current.isProperSubset ? 1 : 0,
      current.matchedCount >= 2 ? 1 : 0,
      -current.tier,
      current.matchedCount,
    ],
  );
}

function isBetterConnectionWildcard(
  candidate: ConnectionWildcardCandidate,
  current: ConnectionWildcardCandidate,
) {
  return isHigherScore(
    [
      candidate.isDifferentConnection ? 1 : 0,
      -candidate.tier,
      candidate.matchedCount,
    ],
    [
      current.isDifferentConnection ? 1 : 0,
      -current.tier,
      current.matchedCount,
    ],
  );
}

function isHigherScore(
  candidate: readonly number[],
  current: readonly number[],
) {
  for (let index = 0; index < candidate.length; index += 1) {
    if (candidate[index]! !== current[index]!) {
      return candidate[index]! > current[index]!;
    }
  }
  return false;
}

function hasSameSlugSet(
  left: ReadonlySet<string>,
  right: ReadonlySet<string> | undefined,
) {
  if (!right || left.size !== right.size) return false;
  for (const slug of left) {
    if (!right.has(slug)) return false;
  }
  return true;
}

function groupByConnection<T>(
  items: readonly T[],
  getConnection: (item: T) => string,
) {
  const grouped = new Map<string, T[]>();
  for (const item of items) {
    const connection = getConnection(item);
    const list = grouped.get(connection);
    if (list) {
      list.push(item);
    } else {
      grouped.set(connection, [item]);
    }
  }
  return grouped;
}

type LowerModelEntry = {
  slug: string;
  connection: string;
};

type PrefixCandidate = {
  prefix: string;
  tier: 0 | 1 | 2;
};

type CrossWildcardMatch = {
  pattern: string;
  prefix: string;
  soleConnection: string | null;
  matchedSlugs: ReadonlySet<string>;
};

type CrossWildcardCandidate = CrossWildcardMatch & {
  tier: 0 | 1 | 2;
  matchedCount: number;
  matchedConnectionCount: number;
  isProperSubset: boolean;
};

type ConnectionWildcardCandidate = {
  pattern: string;
  tier: 0 | 1 | 2;
  matchedCount: number;
  isDifferentConnection: boolean;
};
