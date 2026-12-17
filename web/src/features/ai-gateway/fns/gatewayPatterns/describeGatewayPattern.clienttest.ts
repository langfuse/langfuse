import { describe, expect, it } from "vitest";

import { describeGatewayPattern } from "@/src/features/ai-gateway/fns/gatewayPatterns/describeGatewayPattern";
import { matchesGatewayPatterns } from "@/src/features/ai-gateway/fns/gatewayPatterns/matchesGatewayPatterns";
import { toTypedGatewayPattern } from "@/src/features/ai-gateway/fns/gatewayPatterns/toTypedGatewayPattern";

const describeModelPattern = (pattern: string) =>
  describeGatewayPattern(pattern, {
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
      "Include models matching *mini* from any connection",
      "Include models matching open*:o3",
      "Include all models",
    ]);
  });
});
