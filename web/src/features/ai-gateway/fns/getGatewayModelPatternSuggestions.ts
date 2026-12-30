import type { GatewayProvider } from "@langfuse/shared/src/db";

import {
  getGatewayPatternSuggestions,
  type GatewayPatternSuggestion,
} from "@/src/features/ai-gateway/fns/gatewayPatterns/getGatewayPatternSuggestions";
import type { GatewayEnabledModels } from "@/src/features/ai-gateway/types/gatewayEnabledModels";
import type { GatewayModelPatternSuggestion } from "@/src/features/ai-gateway/types/gatewayModelPatternSuggestion";

const DATED_MODEL_SUFFIX = /-\d{4}-\d{2}-\d{2}|-\d{8}(?:$|-)|-v\d+(?::\d+)?$/i;
const IGNORED_EXAMPLE_MODEL =
  /^ft:|(?:^|[-_/:.])(embedding|moderation|whisper|tts|dall-e|babbage|davinci|audio|realtime|transcribe|search|image|video|sora)(?:$|[-_/:.])/i;

/**
 * Model-specific adapter over `getGatewayPatternSuggestions` that feeds
 * provider connections, models, and virtual models with model-ranking heuristics.
 */
export function getGatewayModelPatternSuggestions(
  query: string,
  enabledModels: GatewayEnabledModels,
  patterns: readonly string[],
  options?: { allowAllModelsWhenNonEmpty?: boolean },
): GatewayModelPatternSuggestion[] {
  return getGatewayPatternSuggestions(
    query,
    {
      sources: enabledModels.connections,
      items: enabledModels.models.map((model) => ({
        slug: model.slug,
        name: model.model,
        meta: model.provider,
      })),
      virtualItems: enabledModels.virtualModels,
    },
    patterns,
    {
      allSearchText: "all models",
      allowAllWhenNonEmpty: options?.allowAllModelsWhenNonEmpty,
      compareExampleItems: compareExampleModels,
      isIgnoredExampleItem: (name) => IGNORED_EXAMPLE_MODEL.test(name),
    },
  ).map(toModelSuggestion);
}

function compareExampleModels(candidate: string, current: string) {
  const rank = (id: string) => {
    if (IGNORED_EXAMPLE_MODEL.test(id)) return 0;
    return DATED_MODEL_SUFFIX.test(id) ? 1 : 2;
  };
  const rankDiff = rank(candidate) - rank(current);
  return rankDiff !== 0 ? rankDiff : current.length - candidate.length;
}

function toModelSuggestion(
  suggestion: GatewayPatternSuggestion<GatewayProvider>,
): GatewayModelPatternSuggestion {
  switch (suggestion.kind) {
    case "all":
      return { kind: "all-models", pattern: null };
    case "source":
      return { kind: "connection", pattern: suggestion.pattern };
    case "virtual":
      return { kind: "virtual-model", pattern: suggestion.pattern };
    case "pattern":
      return { kind: "pattern", pattern: suggestion.pattern };
    case "item":
      return {
        kind: "model",
        pattern: suggestion.pattern,
        provider: suggestion.meta,
      };
    case "typed-pattern":
      return { kind: "typed-pattern", pattern: suggestion.pattern };
  }
}
