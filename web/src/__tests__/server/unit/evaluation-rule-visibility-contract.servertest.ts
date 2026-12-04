import { readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";

const webSrcRoot = resolve(__dirname, "../../..");
const ruleRepositoryPath = join(
  webSrcRoot,
  "features/evals/v2/server/rules/ruleRepository.ts",
);
const publicAndMcpRoots = [
  join(webSrcRoot, "pages/api/public"),
  join(webSrcRoot, "features/public-api"),
  join(webSrcRoot, "features/mcp"),
];

function collectTsFiles(directory: string): string[] {
  const results: string[] = [];
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const fullPath = join(directory, entry.name);
    if (entry.isDirectory()) {
      results.push(...collectTsFiles(fullPath));
    } else if (
      /\.[cm]?tsx?$/.test(entry.name) &&
      !/\.(?:test|spec|clienttest|servertest)\.[cm]?tsx?$/.test(entry.name)
    ) {
      results.push(fullPath);
    }
  }
  return results;
}

describe("evaluation rule visibility contract", () => {
  it("never exposes includeTraceTranscriptRules to public API or MCP surfaces", () => {
    const violations: string[] = [];

    for (const root of publicAndMcpRoots) {
      for (const filePath of collectTsFiles(root)) {
        const contents = readFileSync(filePath, "utf8");
        if (contents.includes("includeTraceTranscriptRules")) {
          violations.push(filePath.slice(webSrcRoot.length + 1));
        }
      }
    }

    expect(
      violations,
      "trace_transcript rules must never opt into visibility from public API or MCP routes",
    ).toEqual([]);
  });

  it("applies visibleRuleWhere or ruleWhere on every read/aggregate/mutation query in ruleRepository.ts except findWrittenRule", () => {
    const source = readFileSync(ruleRepositoryPath, "utf8");
    const exportedBlocks = source.split(/\n(?=export (?:async )?function )/);
    const unguardedFunctions: string[] = [];

    for (const block of exportedBlocks) {
      const fnMatch = block.match(/^export (?:async )?function (\w+)/);
      if (!fnMatch) continue;
      const fnName = fnMatch[1];
      if (fnName === "findWrittenRule") continue;

      const hasRuleQuery =
        /prisma\.evaluationRule\.(?:findMany|findFirst|findUnique|count|groupBy|aggregate|update|updateMany|deleteMany)\s*\(/.test(
          block,
        );
      if (!hasRuleQuery) continue;

      const usesVisibilityFilter = /\b(?:visibleRuleWhere|ruleWhere)\s*\(/.test(
        block,
      );
      if (!usesVisibilityFilter) {
        unguardedFunctions.push(fnName);
      }
    }

    expect(
      unguardedFunctions,
      "Every evaluation-rule query in ruleRepository.ts (except findWrittenRule) must route through visibleRuleWhere or ruleWhere",
    ).toEqual([]);
  });
});
