import { describe, expect, it } from "vitest";

import { getGatewayModelPatternSuggestions } from "@/src/features/ai-gateway/fns/getGatewayModelPatternSuggestions";
import type { GatewayEnabledModels } from "@/src/features/ai-gateway/types/gatewayEnabledModels";

const enabledModels: GatewayEnabledModels = {
  models: [
    { slug: "openai:gpt-5", model: "gpt-5", provider: "OPENAI" },
    { slug: "openai:gpt-5-mini", model: "gpt-5-mini", provider: "OPENAI" },
    { slug: "azure:gpt-5", model: "gpt-5", provider: "OPENAI" },
  ],
  connections: [
    { name: "openai", isCatalogUnknown: false },
    { name: "azure", isCatalogUnknown: false },
    { name: "proxy", isCatalogUnknown: true },
  ],
};

const suggestedPatterns = (query: string, patterns: string[]) =>
  getGatewayModelPatternSuggestions(query, enabledModels, patterns).map(
    (suggestion) => suggestion.pattern,
  );

describe("getGatewayModelPatternSuggestions", () => {
  it("offers all enabled models only while no pattern is set", () => {
    expect(suggestedPatterns("", [])).toEqual([
      null,
      "openai:*",
      "azure:*",
      "proxy:*",
    ]);
    expect(suggestedPatterns("", ["azure:*"])).not.toContain(null);
  });

  it("skips models and connections the current exclude patterns remove", () => {
    expect(suggestedPatterns("", ["-openai:*", "-proxy:*"])).toEqual([
      "azure:*",
    ]);
    expect(suggestedPatterns("gpt", ["-*mini"])).toEqual([
      "openai:gpt-5",
      "azure:gpt-5",
      "*gpt*",
    ]);
  });

  it("suggests excluding a connection when only the exclude prefix is typed", () => {
    expect(suggestedPatterns("-", [])).toEqual([
      "-openai:*",
      "-azure:*",
      "-proxy:*",
    ]);
  });

  it("maps * and 'all models' queries to the all-models option without clearing existing API key patterns", () => {
    expect(getGatewayModelPatternSuggestions("*", enabledModels, [])).toEqual([
      { kind: "all-models", pattern: null },
    ]);
    expect(
      getGatewayModelPatternSuggestions("all", enabledModels, [])[0],
    ).toEqual({ kind: "all-models", pattern: null });
    // API key fields (`allowAllModelsWhenNonEmpty: false`) do not offer `all-models`
    // while patterns are already set so Enter cannot wipe existing excludes.
    expect(
      getGatewayModelPatternSuggestions("*", enabledModels, ["-*opus*"]),
    ).toEqual([{ kind: "typed-pattern", pattern: "*" }]);
    expect(
      getGatewayModelPatternSuggestions("al", enabledModels, ["-*opus*"]),
    ).not.toContainEqual({ kind: "all-models", pattern: null });
    // Policy fields (`allowAllModelsWhenNonEmpty: true`) still offer `all-models`
    // so admins can add `*` alongside excludes.
    expect(
      getGatewayModelPatternSuggestions("*", enabledModels, ["-*opus*"], {
        allowAllModelsWhenNonEmpty: true,
      }),
    ).toEqual([{ kind: "all-models", pattern: null }]);
  });
});
