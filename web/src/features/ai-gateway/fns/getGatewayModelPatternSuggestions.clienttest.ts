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
      "openai:gpt-5",
      "azure:gpt-5",
      "*gpt*",
    ]);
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
      { kind: "pattern", pattern: "oai:gpt-4o*" },
      { kind: "model", pattern: "oai:gpt-5", provider: "OPENAI" },
      {
        kind: "model",
        pattern: "Anthropic:claude-opus-4-6",
        provider: "ANTHROPIC",
      },
    ]);

    // Bedrock-only orgs fall back to dot-namespace / inner-family wildcards that still match real models.
    expect(
      getGatewayModelPatternSuggestions(
        "",
        {
          connections: [{ name: "amazon-bedrock", isCatalogUnknown: false }],
          models: [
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
      { kind: "pattern", pattern: "*:*claude-*" },
      {
        kind: "model",
        pattern: "amazon-bedrock:us.openai.gpt-5.4",
        provider: "BEDROCK",
      },
    ]);

    // Connections with unknown catalogs must not invent patterns without available models.
    expect(
      getGatewayModelPatternSuggestions(
        "",
        {
          connections: [{ name: "proxy", isCatalogUnknown: true }],
          models: [],
        },
        [],
      ),
    ).toEqual([
      { kind: "all-models", pattern: null },
      { kind: "connection", pattern: "proxy:*" },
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
