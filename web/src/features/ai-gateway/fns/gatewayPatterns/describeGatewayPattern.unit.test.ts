import { describe, expect, it } from "vitest";

import { describeGatewayPattern } from "@/src/features/ai-gateway/fns/gatewayPatterns/describeGatewayPattern";
import { getGatewayPatternSuggestions } from "@/src/features/ai-gateway/fns/gatewayPatterns/getGatewayPatternSuggestions";
import { matchesGatewayPatterns } from "@/src/features/ai-gateway/fns/gatewayPatterns/matchesGatewayPatterns";
import { toTypedGatewayPattern } from "@/src/features/ai-gateway/fns/gatewayPatterns/toTypedGatewayPattern";

const describeModelPattern = (pattern: string) =>
  describeGatewayPattern(pattern, {
    itemSingular: "model",
    itemPlural: "models",
    sourceSingular: "connection",
    supportVirtualModels: true,
  });

const models = [
  "openai:gpt-5",
  "openai:gpt-5-mini",
  "openai:o3-preview",
  "anthropic:claude-opus-4",
  "openrouter:meta-llama/llama-4-scout",
];

const allowed = (patterns: string[] | null) =>
  models.filter((model) => matchesGatewayPatterns(patterns, model));

describe("matchesGatewayPatterns", () => {
  it("allows the union of includes minus excludes on the full connection:model slug", () => {
    expect(allowed(null)).toEqual(models);
    expect(allowed(["openai:gpt-5"])).toEqual(["openai:gpt-5"]);
    expect(allowed(["gpt-5"])).toEqual([]);
    expect(allowed(["openai:*", "openrouter:*", "-*preview*"])).toEqual([
      "openai:gpt-5",
      "openai:gpt-5-mini",
      "openrouter:meta-llama/llama-4-scout",
    ]);
    expect(allowed(["*gpt*mini"])).toEqual(["openai:gpt-5-mini"]);
    expect(allowed(["-*opus*"])).toEqual(
      models.filter((model) => !model.includes("opus")),
    );
  });

  it("ignores case, strips whitespace after leading exclude dash, and describes colonless globs accurately", () => {
    expect(allowed(["*GPT-5*", "- OpenAI:*Mini"])).toEqual(["openai:gpt-5"]);
    expect(toTypedGatewayPattern("- github:delete_*")).toBe("-github:delete_*");
    expect(toTypedGatewayPattern("openai*")).toBe("openai*");
    expect(toTypedGatewayPattern("mini")).toBe("*mini*");
    expect(describeModelPattern("-*:gpt-*")).toBe(
      "Exclude models matching gpt-* from any connection",
    );
    expect(describeModelPattern("-openai*")).toBe(
      "Exclude models whose connection:name slug matches openai*",
    );
  });

  it("describes what each pattern does", () => {
    expect(
      [
        "-openai:*",
        "openai:gpt-5",
        "anthropic:*opus*",
        "*mini*",
        "open*:o3",
        "*",
      ].map(describeModelPattern),
    ).toEqual([
      "Exclude all models from the openai connection",
      "Include gpt-5 from the openai connection",
      "Include models matching *opus* from the anthropic connection",
      'Include models whose connection or model name contains "mini"',
      "Include models matching open*:o3",
      "Include all models",
    ]);
  });

  it("matches MCP patterns without a server on tool names only, for includes and excludes", () => {
    const options = { matchItemNameOnly: true };
    const include = toTypedGatewayPattern("search", options)!;
    const exclude = toTypedGatewayPattern("-search", options)!;
    const tools = [
      "github:search_code",
      "github:search_issues",
      "github:delete_repo",
      "elasticsearch:drop_cluster",
    ];
    const allowedTools = (patterns: string[]) =>
      tools.filter((tool) => matchesGatewayPatterns(patterns, tool));

    expect(allowedTools([include])).toEqual([
      "github:search_code",
      "github:search_issues",
    ]);
    expect(allowedTools(["*", exclude])).toEqual([
      "github:delete_repo",
      "elasticsearch:drop_cluster",
    ]);
    expect(
      ["-search*", "*", "-elasticsearch:*"].map((text) =>
        toTypedGatewayPattern(text, options),
      ),
    ).toEqual(["-*:search*", "*", "-elasticsearch:*"]);
    expect(
      ["-*search*", "-*searches*"].map((text) =>
        toTypedGatewayPattern(text, { ...options, editedPattern: "-*search*" }),
      ),
    ).toEqual(["-*search*", "-*:*searches*"]);

    const nouns = {
      itemPlural: "tools",
      itemSingular: "tool",
      sourceSingular: "server",
      ...options,
    };
    const describeToolPattern = (pattern: string) =>
      describeGatewayPattern(pattern, nouns);
    expect(
      [include, exclude, "*search*", "-search*"].map(describeToolPattern),
    ).toEqual([
      'Include tools whose tool name contains "search"',
      'Exclude tools whose tool name contains "search"',
      'Include tools whose tool name contains "search"',
      "Exclude tools matching search* from any server",
    ]);

    const suggest = (
      query: string,
      servers: string[],
      patterns: string[],
      slugs = tools,
    ) =>
      getGatewayPatternSuggestions(
        query,
        {
          sources: servers.map((name) => ({ name, isCatalogUnknown: false })),
          items: slugs
            .filter((slug) => servers.includes(slug.split(":")[0]!))
            .map((slug) => ({
              slug,
              name: slug.split(":")[1]!,
              meta: undefined,
            })),
        },
        patterns,
        { allSearchText: "all tools", ...options },
      ).map(({ pattern }) => pattern);
    expect(suggest("search", ["github"], ["*"])).toEqual([
      "*:*search*",
      "-*:*search*",
      "github:search_code",
      "github:search_issues",
    ]);
    expect(
      suggest("search", ["github", "elasticsearch"], []).slice(0, 2),
    ).toEqual(["*:*search*", "elasticsearch:*"]);
    expect(
      suggest("-search", ["github", "elasticsearch"], []).slice(0, 2),
    ).toEqual(["-*:*search*", "-elasticsearch:*"]);
    expect(suggest("delete", ["github"], [])).toEqual([
      "github:delete_repo",
      "*:*delete*",
    ]);

    const rankedTools = [
      "github-enterprise:list_repos",
      "github:delete",
      "github:delete_repo",
      "github:create_issue",
      "elasticsearch:drop_cluster",
      "linear:linear",
      "linear:list_items",
      "notion:fetch",
      "slack:fetch",
    ];
    const servers = [
      ...new Set(rankedTools.map((slug) => slug.split(":")[0]!)),
    ];
    const firstSuggestion = (query: string) =>
      suggest(query, servers, [], rankedTools)[0];
    const firstByQuery = {
      delete: "github:delete",
      GitHub: "github:*",
      linear: "linear:linear",
      fetch: "*:*fetch*",
      search: "*:*search*",
      dele: "*:*dele*",
      create: "github:create_issue",
      unknown: "*:*unknown*",
    };
    for (const [query, pattern] of Object.entries(firstByQuery)) {
      expect(firstSuggestion(query)).toBe(pattern);
      expect(firstSuggestion(`-${query}`)).toBe(`-${pattern}`);
    }
    expect(["all", "All tools"].map(firstSuggestion)).toEqual([
      "*:*all*",
      null,
    ]);
  });
});
