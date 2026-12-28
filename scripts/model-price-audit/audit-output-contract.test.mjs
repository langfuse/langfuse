import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import test from "node:test";
import {
  buildPullRequestTitle,
  collectTypeModelChanges,
  officialSourceHosts,
  renderAuditSummary,
  renderPullRequestBody,
} from "./audit-output-contract.mjs";

const scriptPath = path.join(
  import.meta.dirname,
  "validate-and-render-audit-output.mjs",
);
const workflowPath = path.join(
  import.meta.dirname,
  "../../.github/workflows/model-price-audit.yml",
);
const repositoryTypesPath = path.join(
  import.meta.dirname,
  "../../packages/shared/src/server/llm/types.ts",
);

const officialSource = "https://developers.openai.com/api/docs/pricing";

const pricingEntry = (modelName, inputPrice = 1) => ({
  modelName,
  pricingTiers: [{ prices: { input: inputPrice } }],
});

const auditRow = ({
  model,
  change = "none",
  priceConfirmed = "yes",
  usageKeyCoverageConfirmed = "yes",
  tieringCorrect = "not_applicable",
  officialSources = [officialSource],
  comments = "Confirmed from the official pricing page.",
}) => ({
  provider: "OpenAI",
  model,
  pricingChecked: "Input pricing",
  priceConfirmed,
  usageKeysChecked: "input",
  usageKeyCoverageConfirmed,
  tieringChecked: "No tiering applies",
  tieringCorrect,
  change,
  officialSources,
  comments,
});

const structuredOutput = (modelsChecked) => ({
  summary: "Audit complete.",
  auditDate: "2026-09-04",
  pullRequestTitle: "",
  modelsChecked,
  changedModels: [],
  skillReferenceUpdates: [],
  workflowUpdates: [],
  unresolvedFindings: [],
  validation: [],
});

const typesSource = ({
  anthropic = ["claude-3"],
  googleAIStudio = ["gemini-2"],
  openAI = ["gpt-4o"],
  vertexAI = ["gemini-2"],
} = {}) => `
export const openAIModels = [
${openAI.map((model) => `  "${model}",`).join("\n")}
] as const;
export const anthropicModels = [
${anthropic.map((model) => `  "${model}",`).join("\n")}
] as const;
export const vertexAIModels = [
${vertexAI.map((model) => `  "${model}",`).join("\n")}
] as const;
export const googleAIStudioModels = [
${googleAIStudio.map((model) => `  "${model}",`).join("\n")}
] as const;
`;

function runContract({
  baseTypes = typesSource(),
  basePrices = [],
  currentTypes = baseTypes,
  currentPrices = basePrices,
  output,
  typesDiff = "",
}) {
  const fixtureDirectory = fs.mkdtempSync(
    path.join(os.tmpdir(), "model-price-audit-output-"),
  );
  const basePath = path.join(fixtureDirectory, "base.json");
  const currentPath = path.join(fixtureDirectory, "current.json");
  const baseTypesPath = path.join(fixtureDirectory, "base-types.ts");
  const currentTypesPath = path.join(fixtureDirectory, "current-types.ts");
  const normalizedOutputPath = path.join(fixtureDirectory, "output.json");
  const typesDiffPath = path.join(fixtureDirectory, "types.diff");
  fs.writeFileSync(basePath, JSON.stringify(basePrices));
  fs.writeFileSync(currentPath, JSON.stringify(currentPrices));
  fs.writeFileSync(baseTypesPath, baseTypes);
  fs.writeFileSync(currentTypesPath, currentTypes);
  fs.writeFileSync(typesDiffPath, typesDiff);

  const result = spawnSync(process.execPath, [scriptPath], {
    encoding: "utf8",
    env: {
      ...process.env,
      BASE_PRICING_FILE: basePath,
      BASE_TYPES_FILE: baseTypesPath,
      CURRENT_PRICING_FILE: currentPath,
      CURRENT_TYPES_FILE: currentTypesPath,
      HAS_REPOSITORY_DIFF: String(
        JSON.stringify(basePrices) !== JSON.stringify(currentPrices) ||
          typesDiff.length > 0,
      ),
      STRUCTURED_OUTPUT: JSON.stringify(output),
      STRUCTURED_OUTPUT_PATH: normalizedOutputPath,
      TYPES_DIFF_FILE: typesDiffPath,
    },
  });
  const normalizedOutput = fs.existsSync(normalizedOutputPath)
    ? JSON.parse(fs.readFileSync(normalizedOutputPath, "utf8"))
    : null;
  fs.rmSync(fixtureDirectory, { force: true, recursive: true });
  return { normalizedOutput, result };
}

test("downgrades unsupported confirmation claims on a no-diff audit", () => {
  const model = "gpt-4o-2024-05-13";
  const { normalizedOutput, result } = runContract({
    output: structuredOutput([
      auditRow({
        model,
        priceConfirmed: "no",
        usageKeyCoverageConfirmed: "yes",
        officialSources: [],
        comments: "Not independently re-fetched during this run.",
      }),
    ]),
  });

  assert.equal(result.status, 0, result.stderr);
  assert.equal(
    normalizedOutput.modelsChecked[0].usageKeyCoverageConfirmed,
    "no",
  );
  assert.equal(normalizedOutput.modelsChecked[0].tieringCorrect, "no");
  assert.match(
    normalizedOutput.modelsChecked[0].comments,
    /downgraded because no approved official source was provided/i,
  );
  assert.match(normalizedOutput.unresolvedFindings[0], new RegExp(model));
  assert.match(result.stderr, /::warning::/);
  assert.match(result.stdout, /gpt-4o-2024-05-13/);
});

test("rejects a changed pricing entry without confirmed prices", () => {
  const model = "gpt-6-astra";
  const { result } = runContract({
    basePrices: [],
    currentPrices: [pricingEntry(model)],
    output: {
      ...structuredOutput([
        auditRow({ model, change: "added", priceConfirmed: "no" }),
      ]),
      pullRequestTitle: "chore(pricing): add gpt-6-astra pricing",
    },
  });

  assert.notEqual(result.status, 0);
  assert.match(
    result.stderr,
    /Changed model rows require confirmed prices: gpt-6-astra/,
  );
});

test("derives changed pricing metadata from the semantic diff", () => {
  const model = "gpt-6-astra";
  const { normalizedOutput, result } = runContract({
    basePrices: [],
    currentPrices: [pricingEntry(model)],
    output: {
      ...structuredOutput([auditRow({ model, change: "none" })]),
      pullRequestTitle: "chore(pricing): add gpt-6-astra pricing",
    },
  });

  assert.equal(result.status, 0, result.stderr);
  assert.equal(normalizedOutput.modelsChecked[0].change, "added");
  assert.deepEqual(normalizedOutput.changedModels, [`${model} (added)`]);
});

test("generates a pull request title when Claude omits it for a model change", () => {
  const { normalizedOutput, result } = runContract({
    basePrices: [pricingEntry("gpt-5.6-sol", 5)],
    currentPrices: [pricingEntry("gpt-5.6-sol", 4)],
    output: structuredOutput([auditRow({ model: "gpt-5.6-sol" })]),
  });

  assert.equal(result.status, 0, result.stderr);
  assert.equal(
    normalizedOutput.pullRequestTitle,
    "chore(pricing): update gpt-5.6-sol",
  );
  assert.match(result.stderr, /::warning::pullRequestTitle was empty/);
});

test("keeps the title empty when no model changed", () => {
  const { normalizedOutput, result } = runContract({
    basePrices: [pricingEntry("gpt-4o")],
    output: structuredOutput([auditRow({ model: "gpt-4o" })]),
  });

  assert.equal(result.status, 0, result.stderr);
  assert.equal(normalizedOutput.pullRequestTitle, "");
});

test("summarizes long generated titles by change counts", () => {
  const removed = Array.from({ length: 12 }, (_, index) => ({
    modelName: `gpt-legacy-snapshot-${index}`,
    expectedChange: "removed",
  }));
  const title = buildPullRequestTitle([
    { modelName: "gpt-6.1-terra", expectedChange: "added" },
    ...removed,
  ]);

  assert.equal(
    title,
    "chore(pricing): add 1 model; remove 12 models from model pickers",
  );
  assert.ok(title.length <= 100);
});

test("accepts TypeSafe docs as the official source for a jev price update", () => {
  const model = "jev";
  const { normalizedOutput, result } = runContract({
    basePrices: [pricingEntry(model, 4.2e-8)],
    currentPrices: [pricingEntry(model, 5e-8)],
    output: {
      ...structuredOutput([
        {
          ...auditRow({
            model,
            change: "updated",
            officialSources: ["https://docs.typesafe.ai/models"],
          }),
          provider: "TypeSafe",
        },
      ]),
      pullRequestTitle: "chore(pricing): update jev pricing",
    },
  });

  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(normalizedOutput.changedModels, [`${model} (updated)`]);
});

test("rejects lookalike TypeSafe source hosts", () => {
  const { result } = runContract({
    output: structuredOutput([
      auditRow({
        model: "jev",
        officialSources: ["https://docs.typesafe.ai.example.com/models"],
      }),
    ]),
  });

  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /not on an approved official domain for jev/);
});

test("accepts platform.openai.com as an official OpenAI pricing source", () => {
  const model = "gpt-6.3-astra";
  const { result } = runContract({
    basePrices: [pricingEntry(model)],
    output: structuredOutput([
      auditRow({
        model,
        officialSources: ["https://platform.openai.com/docs/pricing"],
      }),
    ]),
  });

  assert.equal(result.status, 0, result.stderr);
});

test("rejects automated pricing-entry removal", () => {
  const model = "gpt-4o";
  const { result } = runContract({
    basePrices: [pricingEntry(model)],
    currentPrices: [],
    output: {
      ...structuredOutput([auditRow({ model, change: "updated" })]),
      pullRequestTitle: "chore(pricing): remove gpt-4o pricing",
    },
  });

  assert.notEqual(result.status, 0);
  assert.match(
    result.stderr,
    /Automated pricing-entry removal is not allowed: gpt-4o/,
  );
});

test("ignores object-key ordering when deriving changed pricing metadata", () => {
  const unchangedBefore = {
    modelName: "gpt-4o",
    pricingTiers: [{ prices: { input: 1, output: 2 }, priority: 0 }],
  };
  const unchangedAfter = {
    pricingTiers: [{ priority: 0, prices: { output: 2, input: 1 } }],
    modelName: "gpt-4o",
  };
  const changedBefore = pricingEntry("gpt-6-astra", 1);
  const changedAfter = pricingEntry("gpt-6-astra", 2);
  const { normalizedOutput, result } = runContract({
    basePrices: [unchangedBefore, changedBefore],
    currentPrices: [unchangedAfter, changedAfter],
    output: {
      ...structuredOutput([
        auditRow({ model: "gpt-4o" }),
        auditRow({ model: "gpt-6-astra", change: "updated" }),
      ]),
      pullRequestTitle: "chore(pricing): update gpt-6-astra pricing",
    },
  });

  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(normalizedOutput.changedModels, ["gpt-6-astra (updated)"]);
});

test("reconciles a selectable-model-only addition", () => {
  const model = "gpt-6-astra";
  const { normalizedOutput, result } = runContract({
    basePrices: [pricingEntry(model)],
    currentTypes: typesSource({ openAI: ["gpt-4o", model] }),
    output: {
      ...structuredOutput([auditRow({ model, change: "none" })]),
      pullRequestTitle: "chore(pricing): expose gpt-6-astra in playground",
    },
    typesDiff: `+  "${model}",\n`,
  });

  assert.equal(result.status, 0, result.stderr);
  assert.equal(normalizedOutput.modelsChecked[0].change, "added");
  assert.deepEqual(normalizedOutput.changedModels, [`${model} (added)`]);
});

test("rejects changing a selectable array default model", () => {
  const model = "gpt-6-astra";
  const { result } = runContract({
    basePrices: [pricingEntry(model)],
    currentTypes: typesSource({ openAI: [model, "gpt-4o"] }),
    output: {
      ...structuredOutput([auditRow({ model, change: "added" })]),
      pullRequestTitle: "chore(pricing): expose gpt-6-astra in playground",
    },
    typesDiff: `+  "${model}",\n`,
  });

  assert.notEqual(result.status, 0);
  assert.match(
    result.stderr,
    /openAIModels must keep its first default model unchanged/,
  );
});

test("rejects a selectable model added to the wrong provider array", () => {
  const model = "gpt-6-astra";
  const { result } = runContract({
    basePrices: [pricingEntry(model)],
    currentTypes: typesSource({ anthropic: ["claude-3", model] }),
    output: {
      ...structuredOutput([auditRow({ model, change: "added" })]),
      pullRequestTitle: "chore(pricing): expose gpt-6-astra in playground",
    },
    typesDiff: `+  "${model}",\n`,
  });

  assert.notEqual(result.status, 0);
  assert.match(
    result.stderr,
    /anthropicModels changes require provider Anthropic: gpt-6-astra/,
  );
});

test("uses the pricing delta when the same model also becomes selectable", () => {
  const model = "gpt-6-astra";
  const { normalizedOutput, result } = runContract({
    basePrices: [pricingEntry(model, 1)],
    currentPrices: [pricingEntry(model, 2)],
    currentTypes: typesSource({ openAI: ["gpt-4o", model] }),
    output: {
      ...structuredOutput([auditRow({ model, change: "added" })]),
      pullRequestTitle: "chore(pricing): update and expose gpt-6-astra",
    },
    typesDiff: `+  "${model}",\n`,
  });

  assert.equal(result.status, 0, result.stderr);
  assert.equal(normalizedOutput.modelsChecked[0].change, "updated");
  assert.deepEqual(normalizedOutput.changedModels, [`${model} (updated)`]);
});

const retiredRow = (model, overrides = {}) =>
  auditRow({
    model,
    priceConfirmed: "no",
    usageKeyCoverageConfirmed: "no",
    tieringCorrect: "no",
    officialSources: ["https://developers.openai.com/api/docs/deprecations"],
    comments: "Listed as shut down on the official deprecations page.",
    ...overrides,
  });

test("removes a retired selectable model while keeping its pricing entry", () => {
  const model = "gpt-4o";
  const { normalizedOutput, result } = runContract({
    baseTypes: typesSource({ openAI: ["gpt-4.1", model, "gpt-5"] }),
    basePrices: [pricingEntry(model)],
    currentTypes: typesSource({ openAI: ["gpt-4.1", "gpt-5"] }),
    output: {
      ...structuredOutput([retiredRow(model)]),
      pullRequestTitle: "chore(pricing): remove retired gpt-4o from playground",
    },
    typesDiff: `-  "${model}",\n`,
  });

  assert.equal(result.status, 0, result.stderr);
  assert.equal(normalizedOutput.modelsChecked[0].change, "removed");
  assert.deepEqual(normalizedOutput.changedModels, [`${model} (removed)`]);
  assert.match(result.stdout, /\| Removed \|/);
});

test("removes a retired model listed in several selectable arrays", () => {
  const model = "gemini-1";
  const { normalizedOutput, result } = runContract({
    baseTypes: typesSource({
      googleAIStudio: ["gemini-2", model],
      vertexAI: ["gemini-2", model],
    }),
    currentTypes: typesSource(),
    output: {
      ...structuredOutput([
        {
          ...retiredRow(model, {
            officialSources: ["https://ai.google.dev/gemini-api/docs/models"],
          }),
          provider: "Google",
        },
      ]),
      pullRequestTitle: "chore(pricing): remove retired gemini-1 from pickers",
    },
    typesDiff: `-  "${model}",\n-  "${model}",\n`,
  });

  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(normalizedOutput.changedModels, [`${model} (removed)`]);
});

test("accepts a Google provider alias for a Gemini selectable-model removal", () => {
  const model = "gemini-1";
  const { normalizedOutput, result } = runContract({
    baseTypes: typesSource({
      googleAIStudio: ["gemini-2", model],
      vertexAI: ["gemini-2", model],
    }),
    currentTypes: typesSource(),
    output: {
      ...structuredOutput([
        {
          ...retiredRow(model, {
            officialSources: ["https://ai.google.dev/gemini-api/docs/models"],
          }),
          provider: "Google Gemini",
        },
      ]),
      pullRequestTitle: "chore(pricing): remove retired gemini-1 from pickers",
    },
    typesDiff: `-  "${model}",\n-  "${model}",\n`,
  });

  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(normalizedOutput.changedModels, [`${model} (removed)`]);
});

test("ignores an unresolved other-provider note for a removed selectable model", () => {
  const model = "claude-3-5-sonnet-20240620";
  const anthropicSource =
    "https://platform.claude.com/docs/en/about-claude/model-deprecations";
  const { normalizedOutput, result } = runContract({
    baseTypes: typesSource({ anthropic: ["claude-sonnet-5", model] }),
    basePrices: [pricingEntry(model)],
    currentTypes: typesSource({ anthropic: ["claude-sonnet-5"] }),
    output: {
      ...structuredOutput([
        {
          ...retiredRow(model, { officialSources: [anthropicSource] }),
          provider: "Anthropic",
        },
        {
          ...retiredRow(model, {
            change: "unresolved",
            officialSources: ["https://aws.amazon.com/bedrock/pricing/"],
            comments: "Bedrock extended-access SKU is not representable.",
          }),
          provider: "AWS Bedrock",
        },
      ]),
      pullRequestTitle: "chore(pricing): remove retired claude-3-5-sonnet",
    },
    typesDiff: `-  "${model}",\n`,
  });

  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(normalizedOutput.changedModels, [`${model} (removed)`]);
  const bedrockRow = normalizedOutput.modelsChecked.find(
    (row) => row.provider === "AWS Bedrock",
  );
  assert.equal(bedrockRow.change, "unresolved");
});

test("rejects a selectable-model removal without official evidence", () => {
  const model = "gpt-4o";
  const { result } = runContract({
    baseTypes: typesSource({ openAI: ["gpt-4.1", model] }),
    currentTypes: typesSource({ openAI: ["gpt-4.1"] }),
    output: {
      ...structuredOutput([retiredRow(model, { officialSources: [] })]),
      pullRequestTitle: "chore(pricing): remove retired gpt-4o from playground",
    },
    typesDiff: `-  "${model}",\n`,
  });

  assert.notEqual(result.status, 0);
  assert.match(
    result.stderr,
    /Removed selectable models require official retirement evidence: gpt-4o/,
  );
});

test("promotes the next surviving entry when the default model retires", () => {
  const model = "gpt-4o";
  const { normalizedOutput, result } = runContract({
    baseTypes: typesSource({ openAI: [model, "gpt-4.1", "gpt-5"] }),
    currentTypes: typesSource({ openAI: ["gpt-4.1", "gpt-5"] }),
    output: {
      ...structuredOutput([retiredRow(model)]),
      pullRequestTitle: "chore(pricing): remove retired gpt-4o default",
    },
    typesDiff: `-  "${model}",\n`,
  });

  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(normalizedOutput.changedModels, [`${model} (removed)`]);
});

test("rejects choosing a new default when the default model retires", () => {
  const model = "gpt-4o";
  const { result } = runContract({
    baseTypes: typesSource({ openAI: [model, "gpt-4.1", "gpt-5"] }),
    basePrices: [pricingEntry("gpt-6-astra")],
    currentTypes: typesSource({ openAI: ["gpt-6-astra", "gpt-4.1", "gpt-5"] }),
    output: {
      ...structuredOutput([
        retiredRow(model),
        auditRow({ model: "gpt-6-astra", change: "added" }),
      ]),
      pullRequestTitle: "chore(pricing): replace gpt-4o default",
    },
    typesDiff: `-  "${model}",\n+  "gpt-6-astra",\n`,
  });

  assert.notEqual(result.status, 0);
  assert.match(
    result.stderr,
    /openAIModels must keep its first default model unchanged/,
  );
});

test("rejects emptying a selectable-model array", () => {
  const model = "gpt-4o";
  const { result } = runContract({
    currentTypes: typesSource({ openAI: [] }),
    output: {
      ...structuredOutput([retiredRow(model)]),
      pullRequestTitle: "chore(pricing): remove retired gpt-4o from playground",
    },
    typesDiff: `-  "${model}",\n`,
  });

  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /openAIModels must keep at least one/);
});

test("rejects moving a selectable model between provider arrays", () => {
  const model = "gemini-2";
  const { result } = runContract({
    baseTypes: typesSource({ vertexAI: ["gemini-3", model] }),
    currentTypes: typesSource({
      openAI: ["gpt-4o", model],
      vertexAI: ["gemini-3"],
    }),
    output: {
      ...structuredOutput([retiredRow(model)]),
      pullRequestTitle: "chore(pricing): move gemini-2 in playground",
    },
    typesDiff: `-  "${model}",\n+  "${model}",\n`,
  });

  assert.notEqual(result.status, 0);
  assert.match(
    result.stderr,
    /cannot be both added and removed in one audit: gemini-2/,
  );
});

test("rejects remove-plus-add selectable-model edits", () => {
  const model = "gpt-4o";
  const { result } = runContract({
    basePrices: [pricingEntry(model)],
    output: {
      ...structuredOutput([auditRow({ model, change: "updated" })]),
      pullRequestTitle: "chore(pricing): reorder gpt-4o in playground",
    },
    typesDiff: `-  "${model}",\n+  "${model}",\n`,
  });

  assert.notEqual(result.status, 0);
  assert.match(
    result.stderr,
    /Selectable-model diff does not match model additions and removals/,
  );
});

test("rejects unrelated changes in the selectable-model file", () => {
  const model = "gpt-6-astra";
  const { result } = runContract({
    basePrices: [pricingEntry(model)],
    currentTypes: typesSource({ openAI: ["gpt-4o", model] }),
    output: {
      ...structuredOutput([auditRow({ model, change: "added" })]),
      pullRequestTitle: "chore(pricing): expose gpt-6-astra in playground",
    },
    typesDiff: `+  "${model}",\n+export const unrelated = true;\n`,
  });

  assert.notEqual(result.status, 0);
  assert.match(
    result.stderr,
    /Selectable-model diff contains an unsupported changed line/,
  );
});

test("rejects case-insensitive pricing model collisions", () => {
  const model = "gpt-4o";
  const { result } = runContract({
    basePrices: [pricingEntry(model)],
    currentPrices: [pricingEntry(model), pricingEntry("GPT-4O")],
    output: {
      ...structuredOutput([auditRow({ model, change: "updated" })]),
      pullRequestTitle: "chore(pricing): update gpt-4o pricing",
    },
  });

  assert.notEqual(result.status, 0);
  assert.match(
    result.stderr,
    /Current pricing contains duplicate normalized modelName: GPT-4O/,
  );
});

test("rejects ambiguous evidence rows for a changed model", () => {
  const model = "gpt-6-astra";
  const { result } = runContract({
    currentPrices: [pricingEntry(model)],
    output: {
      ...structuredOutput([
        auditRow({ model }),
        { ...auditRow({ model }), provider: "Azure OpenAI" },
      ]),
      pullRequestTitle: "chore(pricing): add gpt-6-astra pricing",
    },
  });

  assert.notEqual(result.status, 0);
  assert.match(
    result.stderr,
    /modelsChecked must report exactly one row for changed model: gpt-6-astra/,
  );
});

test("clears model-controlled changedModels for non-model diffs", () => {
  const model = "gpt-4o";
  const { normalizedOutput, result } = runContract({
    basePrices: [pricingEntry(model)],
    output: {
      ...structuredOutput([
        auditRow({
          model,
          officialSources: [],
          priceConfirmed: "no",
          usageKeyCoverageConfirmed: "yes",
        }),
      ]),
      changedModels: ["invented-model (added)"],
      pullRequestTitle: "chore(pricing): tighten audit workflow contract",
    },
    typesDiff: "diff --git a/reference.md b/reference.md\n",
  });

  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(normalizedOutput.changedModels, []);
  assert.equal(
    normalizedOutput.modelsChecked[0].usageKeyCoverageConfirmed,
    "no",
  );
});

test("parses the checked-in selectable-model arrays", () => {
  const types = fs.readFileSync(repositoryTypesPath, "utf8");
  assert.deepEqual(collectTypeModelChanges(types, types, ""), []);
});

test("tolerates pre-existing comments inside selectable-model arrays", () => {
  const types = typesSource().replace(
    '  "gpt-4o",',
    '  // Current flagship\n  "gpt-4o",',
  );
  assert.deepEqual(collectTypeModelChanges(types, types, ""), []);
});

test("escapes backslashes and backticks in the proposed title", () => {
  const output = {
    ...structuredOutput([auditRow({ model: "gpt-4o" })]),
    pullRequestTitle: "chore(pricing): check \\ path and `code`",
  };

  assert.match(
    renderAuditSummary(output),
    /chore\(pricing\): check \\\\ path and \\`code\\`/,
  );
});

test("limits the pull request body to changed rows, reasons, and sources", () => {
  const output = {
    ...structuredOutput([
      auditRow({ model: "gpt-4o", comments: "Unchanged row detail." }),
      auditRow({
        model: "gpt-5",
        change: "updated",
        comments: "Cache read lowered from $0.20 to $0.10/MTok.",
      }),
    ]),
    skillReferenceUpdates: ["provider-sources-and-price-keys.md - noted fix"],
    unresolvedFindings: ["Bedrock SKU still ambiguous"],
    validation: ["validate-pricing-file.mjs passed"],
  };

  const body = renderPullRequestBody(output, {
    reportUrl: "https://github.com/langfuse/langfuse/actions/runs/1",
  });

  assert.match(body, /### `gpt-5` \(OpenAI\): updated/);
  assert.match(body, /\*\*Why:\*\* Cache read lowered from \$0\.20/);
  assert.ok(body.includes(`- ${officialSource}`));
  assert.ok(body.includes("provider-sources-and-price-keys.md - noted fix"));
  assert.ok(
    body.includes(
      "[workflow run summary](https://github.com/langfuse/langfuse/actions/runs/1)",
    ),
  );
  assert.match(body, /Checked 2 model entries; 1 unresolved finding\./);
  for (const omitted of [
    "Unchanged row detail.",
    "Bedrock SKU still ambiguous",
    "validate-pricing-file.mjs passed",
    "| Provider |",
  ]) {
    assert.ok(!body.includes(omitted), `body must omit ${omitted}`);
  }

  const workflow = fs.readFileSync(workflowPath, "utf8");
  const bodyStep = workflow.slice(
    workflow.lastIndexOf(
      "{",
      workflow.indexOf('> "$RUNNER_TEMP/model-price-audit-pr-body.md"'),
    ),
    workflow.indexOf('> "$RUNNER_TEMP/model-price-audit-pr-body.md"'),
  );
  assert.match(bodyStep, /render-pull-request-body\.mjs/);
  assert.doesNotMatch(bodyStep, /claude-model-price-audit\.txt/);
});

test("gives the audit prompt every host the validator approves", () => {
  const workflow = fs.readFileSync(workflowPath, "utf8");
  const listHostsScript = workflow.match(
    /id: approved-source-hosts\n\s+run: \|\n([\s\S]*?)\n\n/,
  )[1];
  const outputDirectory = fs.mkdtempSync(
    path.join(os.tmpdir(), "model-price-audit-hosts-"),
  );
  const outputPath = path.join(outputDirectory, "github-output");
  const result = spawnSync("bash", ["-e", "-c", listHostsScript], {
    cwd: path.join(import.meta.dirname, "../.."),
    encoding: "utf8",
    env: { ...process.env, GITHUB_OUTPUT: outputPath },
  });
  const stepOutput = fs.readFileSync(outputPath, "utf8");
  fs.rmSync(outputDirectory, { force: true, recursive: true });

  assert.equal(result.status, 0, result.stderr);
  assert.equal(stepOutput, `hosts=${officialSourceHosts.join(", ")}\n`);
  assert.match(
    workflow,
    /Approved source hosts: \$\{\{ steps\.approved-source-hosts\.outputs\.hosts \}\}/,
  );
});

test("runs formatting cleanup before the extracted output contract", () => {
  const workflow = fs.readFileSync(workflowPath, "utf8");
  const cleanupIndex = workflow.indexOf(
    "      - name: Discard pricing-only formatting changes",
  );
  const summaryIndex = workflow.indexOf("      - name: Write audit summary");

  const discardIndex = workflow.indexOf(
    "      - name: Discard edits without price or selectable-model changes",
  );

  assert.ok(cleanupIndex >= 0, "workflow must clean up formatting-only diffs");
  assert.ok(
    cleanupIndex < discardIndex && discardIndex < summaryIndex,
    "edits without model changes must be discarded after formatting cleanup and before reconciliation",
  );
  assert.ok(
    cleanupIndex < summaryIndex,
    "semantic cleanup must run before report reconciliation",
  );
  assert.match(
    workflow,
    /node scripts\/model-price-audit\/validate-and-render-audit-output\.mjs/,
  );
  assert.match(
    workflow,
    /run: node --test scripts\/model-price-audit\/\*\.test\.mjs/,
  );
  assert.equal(
    workflow.match(
      /run: node --test scripts\/model-price-audit\/\*\.test\.mjs/g,
    ).length,
    2,
  );
  assert.ok(
    workflow.lastIndexOf(
      "run: node --test scripts/model-price-audit/*.test.mjs",
    ) > workflow.indexOf("      - name: Run Claude price audit"),
    "guardrail tests must rerun after permitted workflow self-edits",
  );
  assert.doesNotMatch(workflow, /node <<'NODE' \| tee/);
  assert.match(
    workflow,
    /Bash\(node scripts\/model-price-audit\/list-required-audit-rows\.mjs\)/,
    "the audit must be allowed to list the rows the validator expects",
  );
  assert.match(
    workflow,
    /run the allowed exact `node scripts\/model-price-audit\/list-required-audit-rows\.mjs` command/,
  );
});
