import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

const README_PATH = join(__dirname, "../query-ast/README.md");
const RECIPES_PATH = join(__dirname, "query-ast-readme.types.assert.ts");

const README_MARKER = /^<!-- region: ([a-z0-9-]+) -->$/;
const TS_FENCE = /^(```|~~~)\s*(ts|tsx|typescript|mts|cts)\b/i;
const REGION_START = /^(\s*)\/\/ #region ([a-z0-9-]+)$/;
const REGION_END = /^\s*\/\/ #endregion$/;

/**
 * Each ```ts block of the README, keyed by the region marker above it. Any
 * other TypeScript fence (```typescript, ```tsx, ~~~ts, indented) throws.
 */
function readmeBlocks(text: string): Map<string, string> {
  const lines = text.split("\n");
  const blocks = new Map<string, string>();
  for (let i = 0; i < lines.length; i++) {
    if (!TS_FENCE.test(lines[i].trim())) continue;
    if (lines[i] !== "```ts") {
      throw new Error(
        `README line ${i + 1}: write a TypeScript block as an unindented \`\`\`ts fence`,
      );
    }
    let m = i - 1;
    while (m >= 0 && lines[m].trim() === "") m--;
    const name = lines[m]?.match(README_MARKER)?.[1];
    if (!name) {
      throw new Error(
        `README line ${i + 1}: a \`\`\`ts block needs a <!-- region: <name> --> marker above it`,
      );
    }
    const end = lines.indexOf("```", i + 1);
    if (end === -1) throw new Error(`README line ${i + 1}: unclosed block`);
    if (blocks.has(name)) throw new Error(`README: region ${name} twice`);
    blocks.set(name, lines.slice(i + 1, end).join("\n"));
    i = end;
  }
  return blocks;
}

/** Each `// #region <name>` body, dedented by its marker's indentation. */
function regions(text: string): Map<string, string> {
  const lines = text.split("\n");
  const found = new Map<string, string>();
  for (let i = 0; i < lines.length; i++) {
    const start = lines[i].match(REGION_START);
    if (!start) continue;
    const [, indent, name] = start;
    const end = lines.findIndex((l, j) => j > i && REGION_END.test(l));
    if (end === -1) throw new Error(`region ${name}: no #endregion`);
    const body = lines.slice(i + 1, end).map((line) => {
      if (line === "") return line;
      if (!line.startsWith(indent)) {
        throw new Error(`region ${name}: line indented less than its marker`);
      }
      return line.slice(indent.length);
    });
    if (found.has(name)) throw new Error(`region ${name} twice`);
    found.set(name, body.join("\n"));
    i = end;
  }
  return found;
}

describe("query-ast README recipes", () => {
  const blocks = readmeBlocks(readFileSync(README_PATH, "utf8"));
  const recipes = regions(readFileSync(RECIPES_PATH, "utf8"));

  it("has one region per README block", () => {
    expect([...blocks.keys()].sort()).toEqual([...recipes.keys()].sort());
  });

  it.each([...blocks.keys()])(
    "README block %s is its type-checked region verbatim",
    (name) => {
      expect(blocks.get(name)).toBe(recipes.get(name));
    },
  );
});
