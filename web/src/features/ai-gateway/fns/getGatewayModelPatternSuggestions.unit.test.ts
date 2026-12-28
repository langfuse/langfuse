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
      "*:gpt-*",
      "openai:gpt-5",
      "azure:gpt-5",
    ]);
    expect(suggestedPatterns("", ["azure:*"])).not.toContain(null);
  });

  it("skips models and connections the current exclude patterns remove", () => {
    expect(suggestedPatterns("", ["-openai:*", "-proxy:*"])).toEqual([
      "azure:*",
      "*:gpt-*",
      "azure:gpt-5",
    ]);
    expect(suggestedPatterns("gpt", ["-*mini"])).toEqual([
      "*gpt*",
      "*:*gpt*",
      "openai:gpt-5",
      "azure:gpt-5",
    ]);
  });

  it("suggests wildcard and exclude syntaxes alongside models while typing", () => {
    const anthropicModels: GatewayEnabledModels = {
      connections: [
        { name: "my-anthropic", isCatalogUnknown: true },
        { name: "anthropic", isCatalogUnknown: false },
      ],
      models: [
        {
          slug: "anthropic:claude-opus-5-5",
          model: "claude-opus-5-5",
          provider: "ANTHROPIC",
        },
        {
          slug: "anthropic:claude-opus-4-6",
          model: "claude-opus-4-6",
          provider: "ANTHROPIC",
        },
        {
          slug: "anthropic:claude-sonnet-4-6",
          model: "claude-sonnet-4-6",
          provider: "ANTHROPIC",
        },
      ],
    };

    expect(
      getGatewayModelPatternSuggestions("anthropic:", anthropicModels, [
        "*",
      ]).map((suggestion) => suggestion.pattern),
    ).toEqual([
      "anthropic:*",
      "-anthropic:*",
      "anthropic:claude-*",
      "anthropic:claude-opus-5-5",
      "anthropic:claude-opus-4-6",
      "anthropic:claude-sonnet-4-6",
    ]);

    expect(
      getGatewayModelPatternSuggestions(
        "anthropic:claude-opus",
        anthropicModels,
        ["*"],
      ).map((suggestion) => suggestion.pattern),
    ).toEqual([
      "anthropic:claude-opus*",
      "-anthropic:claude-opus*",
      "anthropic:claude-opus-5-5",
      "anthropic:claude-opus-4-6",
      "anthropic:claude-opus",
    ]);

    expect(
      getGatewayModelPatternSuggestions("opus", anthropicModels, ["*"]).map(
        (suggestion) => suggestion.pattern,
      ),
    ).toEqual([
      "*opus*",
      "*:*opus*",
      "-*opus*",
      "anthropic:claude-opus-5-5",
      "anthropic:claude-opus-4-6",
    ]);

    // Without an existing include pattern, exclude variants are only offered when `-` is typed.
    expect(
      getGatewayModelPatternSuggestions("anthropic:", anthropicModels, []).map(
        (suggestion) => suggestion.pattern,
      ),
    ).toEqual([
      "anthropic:*",
      "anthropic:claude-*",
      "anthropic:claude-opus-5-5",
      "anthropic:claude-opus-4-6",
      "anthropic:claude-sonnet-4-6",
    ]);

    // A partial connection prefix with trailing colon falls back to prefix matching.
    expect(
      getGatewayModelPatternSuggestions("anth:", anthropicModels, []).map(
        (suggestion) => suggestion.pattern,
      ),
    ).toEqual(["anthropic:*"]);

    // Typing an exact slug keeps the exact model first so Enter does not widen it to a wildcard.
    expect(suggestedPatterns("openai:gpt-5", [])).toEqual([
      "openai:gpt-5",
      "openai:gpt-5*",
      "openai:gpt-5-mini",
    ]);
    expect(suggestedPatterns("-openai:gpt-5", [])).toEqual([
      "-openai:gpt-5",
      "-openai:gpt-5*",
      "-openai:gpt-5-mini",
    ]);

    // Exclude suggestions are omitted when current includes do not cover any matched model.
    expect(
      getGatewayModelPatternSuggestions("anthropic:", anthropicModels, [
        "openai:*",
      ]).map((suggestion) => suggestion.pattern),
    ).not.toContain("-anthropic:*");
    expect(
      getGatewayModelPatternSuggestions("opus", anthropicModels, [
        "openai:*",
      ]).map((suggestion) => suggestion.pattern),
    ).not.toContain("-*opus*");
  });

  it("builds empty-state wildcard and model examples from available org connections and models", () => {
    const multiConnectionOrg: GatewayEnabledModels = {
      connections: [
        { name: "oai", isCatalogUnknown: false },
        { name: "Anthropic", isCatalogUnknown: false },
        { name: "amazon-bedrock", isCatalogUnknown: false },
      ],
      models: [
        { slug: "oai:babbage-002", model: "babbage-002", provider: "OPENAI" },
        {
          slug: "oai:text-embedding-3-small",
          model: "text-embedding-3-small",
          provider: "OPENAI",
        },
        { slug: "oai:gpt-4o", model: "gpt-4o", provider: "OPENAI" },
        { slug: "oai:gpt-4o-mini", model: "gpt-4o-mini", provider: "OPENAI" },
        {
          slug: "oai:gpt-4o-2024-11-20",
          model: "gpt-4o-2024-11-20",
          provider: "OPENAI",
        },
        { slug: "oai:gpt-5", model: "gpt-5", provider: "OPENAI" },
        { slug: "oai:gpt-5-mini", model: "gpt-5-mini", provider: "OPENAI" },
        { slug: "oai:o3-pro", model: "o3-pro", provider: "OPENAI" },
        {
          slug: "Anthropic:claude-opus-4-6",
          model: "claude-opus-4-6",
          provider: "ANTHROPIC",
        },
        {
          slug: "Anthropic:claude-sonnet-4-6",
          model: "claude-sonnet-4-6",
          provider: "ANTHROPIC",
        },
        {
          slug: "Anthropic:claude-haiku-4-5-20251001",
          model: "claude-haiku-4-5-20251001",
          provider: "ANTHROPIC",
        },
        {
          slug: "amazon-bedrock:us.anthropic.claude-sonnet-4-6-v1:0",
          model: "us.anthropic.claude-sonnet-4-6-v1:0",
          provider: "BEDROCK",
        },
        {
          slug: "amazon-bedrock:anthropic.claude-3-7-sonnet-20250219-v1:0",
          model: "anthropic.claude-3-7-sonnet-20250219-v1:0",
          provider: "BEDROCK",
        },
      ],
    };

    expect(
      getGatewayModelPatternSuggestions("", multiConnectionOrg, []),
    ).toEqual([
      { kind: "all-models", pattern: null },
      { kind: "connection", pattern: "oai:*" },
      { kind: "connection", pattern: "Anthropic:*" },
      { kind: "connection", pattern: "amazon-bedrock:*" },
      { kind: "pattern", pattern: "*:gpt-*" },
      { kind: "model", pattern: "oai:gpt-5", provider: "OPENAI" },
      {
        kind: "model",
        pattern: "Anthropic:claude-opus-4-6",
        provider: "ANTHROPIC",
      },
    ]);

    // Bedrock-only orgs keep the representative dotted prefix even if an ignored hyphenated model exists.
    expect(
      getGatewayModelPatternSuggestions(
        "",
        {
          connections: [{ name: "amazon-bedrock", isCatalogUnknown: false }],
          models: [
            {
              slug: "amazon-bedrock:text-embedding-v1",
              model: "text-embedding-v1",
              provider: "BEDROCK",
            },
            {
              slug: "amazon-bedrock:us.anthropic.claude-sonnet-4-6-v1:0",
              model: "us.anthropic.claude-sonnet-4-6-v1:0",
              provider: "BEDROCK",
            },
            {
              slug: "amazon-bedrock:anthropic.claude-3-7-sonnet-20250219-v1:0",
              model: "anthropic.claude-3-7-sonnet-20250219-v1:0",
              provider: "BEDROCK",
            },
            {
              slug: "amazon-bedrock:us.openai.gpt-5.4",
              model: "us.openai.gpt-5.4",
              provider: "BEDROCK",
            },
          ],
        },
        [],
      ),
    ).toEqual([
      { kind: "all-models", pattern: null },
      { kind: "connection", pattern: "amazon-bedrock:*" },
      { kind: "pattern", pattern: "*:us.openai.*" },
      {
        kind: "model",
        pattern: "amazon-bedrock:us.openai.gpt-5.4",
        provider: "BEDROCK",
      },
    ]);

    // Non-dotted families still beat dotted representative prefixes when a shorter model like `o3` has no delimiter.
    expect(
      getGatewayModelPatternSuggestions(
        "",
        {
          connections: [
            { name: "oai", isCatalogUnknown: false },
            { name: "amazon-bedrock", isCatalogUnknown: false },
          ],
          models: [
            { slug: "oai:o3", model: "o3", provider: "OPENAI" },
            { slug: "oai:gpt-4o", model: "gpt-4o", provider: "OPENAI" },
            {
              slug: "amazon-bedrock:us.openai.gpt-5.4",
              model: "us.openai.gpt-5.4",
              provider: "BEDROCK",
            },
          ],
        },
        [],
      ),
    ).toContainEqual({ kind: "pattern", pattern: "*:gpt-*" });

    // Hyphenated vendor prefixes before `/` stay intact instead of splitting at the hyphen.
    expect(
      getGatewayModelPatternSuggestions(
        "",
        {
          connections: [{ name: "openrouter", isCatalogUnknown: false }],
          models: [
            {
              slug: "openrouter:meta-llama/llama-4-scout",
              model: "meta-llama/llama-4-scout",
              provider: "OPENROUTER",
            },
          ],
        },
        [],
      ),
    ).toEqual([
      { kind: "all-models", pattern: null },
      { kind: "connection", pattern: "openrouter:*" },
      { kind: "pattern", pattern: "*:meta-llama/*" },
      {
        kind: "model",
        pattern: "openrouter:meta-llama/llama-4-scout",
        provider: "OPENROUTER",
      },
    ]);
  });

  it("suggests excluding a connection when only the exclude prefix is typed", () => {
    expect(suggestedPatterns("-", [])).toEqual([
      "-openai:*",
      "-azure:*",
      "-proxy:*",
    ]);
    expect(suggestedPatterns("- openai:gpt-5", [])).toEqual([
      "-openai:gpt-5",
      "-openai:gpt-5*",
      "-openai:gpt-5-mini",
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
    // when explicitly typing `*`, but keep the empty dropdown free of it when patterns already exist.
    expect(
      getGatewayModelPatternSuggestions("*", enabledModels, ["-*opus*"], {
        allowAllModelsWhenNonEmpty: true,
      }),
    ).toEqual([{ kind: "all-models", pattern: null }]);
    expect(
      getGatewayModelPatternSuggestions("", enabledModels, ["openai:gpt-5"], {
        allowAllModelsWhenNonEmpty: true,
      }).map((s) => s.pattern),
    ).not.toContain(null);
  });

  it("suggests route:* and individual route:<slug> virtual models", () => {
    const withVirtualModels: GatewayEnabledModels = {
      ...enabledModels,
      virtualModels: [
        { slug: "coding-v2", fullSlug: "route:coding-v2" },
        { slug: "fast-chat", fullSlug: "route:fast-chat" },
      ],
    };

    const empty = getGatewayModelPatternSuggestions("", withVirtualModels, []);
    expect(empty).toContainEqual({
      kind: "virtual-model",
      pattern: "route:*",
    });

    const typedPrefix = getGatewayModelPatternSuggestions(
      "route:",
      withVirtualModels,
      [],
    );
    expect(typedPrefix.map((s) => s.pattern)).toEqual([
      "route:*",
      "route:coding-v2",
      "route:fast-chat",
    ]);

    const excludePrefix = getGatewayModelPatternSuggestions(
      "-",
      withVirtualModels,
      [],
    );
    expect(excludePrefix).toContainEqual({
      kind: "virtual-model",
      pattern: "-route:*",
    });
  });
});
