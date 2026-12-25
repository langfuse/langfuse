import { beforeEach, describe, expect, it, vi } from "vitest";
import Decimal from "decimal.js";
import { matchPricingTier, UsageDetails } from "@langfuse/shared/src/server";

const transaction = vi.hoisted(() => vi.fn());

vi.mock("@langfuse/shared/src/db", () => ({
  prisma: { $transaction: transaction },
}));

import {
  type DefaultModelPrice,
  upsertModelWithTiers,
} from "./upsertDefaultModelPrices";
import defaultModelPrices from "../constants/default-model-prices.json";

describe("default Bedrock Topics model prices", () => {
  it.each([
    { modelName: "us.openai.gpt-5.6-luna", hasOutput: true },
    { modelName: "us.openai.gpt-6-luna", hasOutput: true },
    { modelName: "global.openai.gpt-6-luna", hasOutput: true },
    { modelName: "us.openai.gpt-5.6-terra", hasOutput: true },
    { modelName: "us.cohere.embed-v4:0", hasOutput: false },
    { modelName: "eu.cohere.embed-v4:0", hasOutput: false },
    { modelName: "us.anthropic.claude-opus-4-7", hasOutput: true },
    { modelName: "ca.anthropic.claude-haiku-5-5", hasOutput: true },
    {
      modelName: "in.anthropic.claude-haiku-4-5-20251001-v1:0",
      hasOutput: true,
    },
    { modelName: "in.anthropic.claude-haiku-5-5", hasOutput: true },
    { modelName: "in.anthropic.claude-sonnet-5", hasOutput: true },
    { modelName: "ca.anthropic.claude-sonnet-5-5", hasOutput: true },
  ])("matches and prices $modelName", ({ modelName, hasOutput }) => {
    const matches = defaultModelPrices.filter(({ matchPattern }) =>
      // Both catalogue patterns and model names are checked-in test fixtures.
      // nosemgrep: javascript.lang.security.audit.detect-non-literal-regexp.detect-non-literal-regexp
      new RegExp(matchPattern.replace(/^\(\?i\)/, ""), "i").test(modelName),
    );
    expect(matches).toHaveLength(1);
    const defaultPrices = matches[0].pricingTiers.find(
      (tier) => tier.isDefault,
    )?.prices;
    expect(defaultPrices?.input).toBeGreaterThan(0);
    if (hasOutput) {
      expect(defaultPrices?.output).toBeGreaterThan(0);
    }
  });
  it("counts cache reads and writes at the Bedrock long-context boundary", () => {
    const model = defaultModelPrices.find(
      ({ modelName }) => modelName === "us.openai.gpt-6-luna",
    )!;
    const tiers = model.pricingTiers.map((tier) => ({
      ...tier,
      conditions:
        tier.conditions as DefaultModelPrice["pricingTiers"][number]["conditions"],
      prices: Object.entries(tier.prices).map(([usageType, price]) => ({
        usageType,
        price: new Decimal(price),
      })),
    }));
    const usage = {
      input: 100_000,
      input_cached_tokens: 100_000,
      input_cache_creation: 72_000,
      output: 1_000,
      output_reasoning_tokens: 1_000,
    };
    const standard = matchPricingTier(tiers, usage);
    expect(standard?.pricingTierName).toBe("Standard");
    const longContext = matchPricingTier(tiers, { ...usage, input: 100_001 });
    expect(longContext?.pricingTierName).toBe("Large Context (>272K)");
    expect(longContext?.prices.input.toNumber()).toBeGreaterThan(
      standard!.prices.input.toNumber(),
    );
    expect(longContext?.prices.output_reasoning_tokens.toNumber()).toBe(
      longContext?.prices.output.toNumber(),
    );
    expect(
      longContext?.prices.output_reasoning_tokens.toNumber(),
    ).toBeGreaterThan(standard!.prices.output_reasoning_tokens.toNumber());
  });
});

describe("upsertModelWithTiers", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("vacates existing priorities before applying a reordered tier layout", async () => {
    const calls: string[] = [];
    const tx = {
      model: {
        upsert: vi.fn().mockImplementation(() => {
          calls.push("model.upsert");
        }),
      },
      pricingTier: {
        deleteMany: vi.fn(),
        update: vi.fn().mockImplementation(({ data }) => {
          calls.push(`tier.update:${data.priority}`);
        }),
        upsert: vi.fn().mockImplementation(({ create }) => {
          calls.push(`tier.upsert:${create.priority}`);
        }),
      },
      price: {
        findMany: vi.fn().mockResolvedValue([]),
        deleteMany: vi.fn(),
        upsert: vi.fn(),
      },
    };

    transaction.mockImplementation(
      async (callback: (client: typeof tx) => Promise<void>) => callback(tx),
    );

    const model = {
      id: "model-id",
      modelName: "Model",
      matchPattern: "(?i)^model$",
      createdAt: new Date("2026-01-01"),
      updatedAt: new Date("2026-02-01"),
      tokenizerConfig: null,
      tokenizerId: null,
      pricingTiers: [
        {
          id: "standard",
          name: "Standard",
          isDefault: true,
          priority: 0,
          conditions: [],
          prices: {},
        },
        {
          id: "priority",
          name: "Priority",
          isDefault: false,
          priority: 1,
          conditions: [],
          prices: {},
        },
        {
          id: "large-context",
          name: "Large Context",
          isDefault: false,
          priority: 2,
          conditions: [],
          prices: {},
        },
      ],
    } satisfies DefaultModelPrice;

    await upsertModelWithTiers(model, {
      updatedAt: new Date("2026-01-01"),
      tiers: [
        {
          id: "standard",
          name: "Standard",
          priority: 0,
          isDefault: true,
        },
        {
          id: "large-context",
          name: "Large Context",
          priority: 1,
          isDefault: false,
        },
      ],
    });

    expect(calls).toEqual([
      "model.upsert",
      "tier.update:3",
      "tier.update:4",
      "tier.upsert:0",
      "tier.upsert:1",
      "tier.upsert:2",
    ]);
  });
});

describe("default GPT-5.4 mini and nano prices", () => {
  it("prices all reasoning aliases at each tier's output rate", () => {
    const modelNames = [
      "gpt-5.4-mini",
      "gpt-5.4-mini-2026-03-17",
      "gpt-5.4-nano",
      "gpt-5.4-nano-2026-03-17",
    ];

    for (const modelName of modelNames) {
      const model = defaultModelPrices.find(
        (defaultModel) => defaultModel.modelName === modelName,
      );

      expect(model, modelName).toBeDefined();
      if (!model) continue;

      for (const tier of model.pricingTiers) {
        expect(tier.prices, `${modelName}/${tier.name}`).toMatchObject({
          output_reasoning_tokens: tier.prices.output,
          output_reasoning: tier.prices.output,
          reasoning_tokens: tier.prices.output,
        });
      }

      const standardTier = model.pricingTiers.find((tier) => tier.isDefault);
      expect(standardTier?.prices.output, modelName).toBeGreaterThan(0);
    }
  });
});

describe("default OpenAI cache-write prices", () => {
  it.each([
    "gpt-5.4-mini",
    "gpt-5.4-mini-2026-03-17",
    "gpt-5.5-2026-04-23",
    "gpt-4.1",
    "gpt-5.6-sol",
    "gpt-6-sol",
  ])("prices Responses API cache writes for %s", (modelName) => {
    const model = defaultModelPrices.find(
      (defaultModel) => defaultModel.modelName === modelName,
    );
    expect(model).toBeDefined();
    if (!model) return;

    const usageDetails = UsageDetails.parse({
      input_tokens: 230_000,
      output_tokens: 1_000,
      total_tokens: 231_000,
      input_tokens_details: { cached_tokens: 0, cache_write_tokens: 227_060 },
    }) as Record<string, number>;

    const match = matchPricingTier(
      model.pricingTiers.map((tier) => ({
        ...tier,
        conditions:
          tier.conditions as DefaultModelPrice["pricingTiers"][number]["conditions"],
        prices: Object.entries(tier.prices).map(([usageType, price]) => ({
          usageType,
          price: new Decimal(price),
        })),
      })),
      usageDetails,
    );
    expect(match?.pricingTierName).toBe("Standard");

    const unpricedUsageKeys = Object.keys(usageDetails).filter(
      (usageType) => usageType !== "total" && !match?.prices[usageType],
    );
    expect(unpricedUsageKeys).toEqual([]);
    expect(match?.prices.input_cache_write_tokens?.toNumber()).toBeGreaterThan(
      0,
    );
  });

  it.each(["gpt-5.4", "gpt-5.4-2026-03-05", "gpt-5.5-2026-04-23"])(
    "counts flat cache writes toward the %s large-context threshold",
    (modelName) => {
      const model = defaultModelPrices.find(
        (defaultModel) => defaultModel.modelName === modelName,
      );
      expect(model).toBeDefined();
      if (!model) return;

      const match = matchPricingTier(
        model.pricingTiers.map((tier) => ({
          ...tier,
          conditions:
            tier.conditions as DefaultModelPrice["pricingTiers"][number]["conditions"],
          prices: Object.entries(tier.prices).map(([usageType, price]) => ({
            usageType,
            price: new Decimal(price),
          })),
        })),
        { input: 100_000, cache_write_tokens: 200_000, output: 1_000 },
      );
      expect(match?.pricingTierName).toBe("Large Context (>272K)");
    },
  );
});

describe("default GPT-6.2 Cyber match pattern", () => {
  it.each([
    { modelName: "gpt-6.2-cyber", expected: ["gpt-6.2-cyber"] },
    { modelName: "gpt-6-2-cyber", expected: [] },
  ])("matches $modelName to $expected", ({ modelName, expected }) => {
    const matches = defaultModelPrices.filter(({ matchPattern }) =>
      // Both catalogue patterns and model names are checked-in test fixtures.
      // nosemgrep: javascript.lang.security.audit.detect-non-literal-regexp.detect-non-literal-regexp
      new RegExp(matchPattern.replace(/^\(\?i\)/, ""), "i").test(modelName),
    );
    expect(matches.map((model) => model.modelName)).toEqual(expected);
  });
});

describe("default Gemini Helium prices", () => {
  // Gemini API reports `serviceTier`; Vertex AI reports `trafficType`.
  it.each([
    { modelName: "gemini-helium", serviceTier: undefined, tier: "Standard" },
    {
      modelName: "google/gemini-helium",
      serviceTier: "ON_DEMAND",
      tier: "Standard",
    },
    {
      modelName: "googleai/gemini-helium",
      serviceTier: "priority",
      tier: "Priority",
    },
    {
      modelName: "gemini-helium",
      serviceTier: "ON_DEMAND_PRIORITY",
      tier: "Priority",
    },
    { modelName: "GEMINI-HELIUM", serviceTier: "flex", tier: "Flex" },
  ])(
    "prices $modelName with service tier $serviceTier as $tier",
    ({ modelName, serviceTier, tier }) => {
      const matches = defaultModelPrices.filter(({ matchPattern }) =>
        // Both catalogue patterns and model names are checked-in test fixtures.
        // nosemgrep: javascript.lang.security.audit.detect-non-literal-regexp.detect-non-literal-regexp
        new RegExp(matchPattern.replace(/^\(\?i\)/, ""), "i").test(modelName),
      );
      expect(matches.map((model) => model.modelName)).toEqual([
        "gemini-helium",
      ]);

      const match = matchPricingTier(
        matches[0].pricingTiers.map((pricingTier) => ({
          ...pricingTier,
          conditions:
            pricingTier.conditions as DefaultModelPrice["pricingTiers"][number]["conditions"],
          prices: Object.entries(pricingTier.prices).map(
            ([usageType, price]) => ({
              usageType,
              price: new Decimal(price),
            }),
          ),
        })),
        { input: 10_000, input_cached_tokens: 5_000, output: 1_000 },
        { modelParameters: serviceTier ? { service_tier: serviceTier } : {} },
      );
      expect(match?.pricingTierName).toBe(tier);
    },
  );
});

describe("default Gemini Pro pricing tiers", () => {
  it.each(["gemini-3.1-pro-preview", "gemini-2.5-pro"])(
    "selects %s tiers at the cached-input context boundary",
    (modelName) => {
      const model = defaultModelPrices.find(
        (defaultModel) => defaultModel.modelName === modelName,
      );
      expect(model).toBeDefined();
      if (!model) return;

      const tiers = model.pricingTiers.map((tier) => ({
        ...tier,
        conditions:
          tier.conditions as DefaultModelPrice["pricingTiers"][number]["conditions"],
        prices: Object.entries(tier.prices).map(([usageType, price]) => ({
          usageType,
          price: new Decimal(price),
        })),
      }));

      const matchedByTierName = new Map<
        string,
        Record<"input" | "output" | "input_cached_tokens", number>
      >();

      for (const cachedTokens of [50_000, 50_001]) {
        const largeContext = cachedTokens > 50_000;
        for (const serviceTier of ["priority", "standard", undefined]) {
          const priority = serviceTier === "priority";
          const expectedTierName = priority
            ? largeContext
              ? "Priority Large Context"
              : "Priority"
            : largeContext
              ? "Large Context"
              : "Standard";
          const match = matchPricingTier(
            tiers,
            {
              input: 150_000,
              input_cached_tokens: cachedTokens,
              output: 1_000,
            },
            {
              modelParameters: serviceTier ? { service_tier: serviceTier } : {},
            },
          );

          expect(match?.pricingTierName).toBe(expectedTierName);

          const prices = {
            input: match!.prices.input.toNumber(),
            output: match!.prices.output.toNumber(),
            input_cached_tokens: match!.prices.input_cached_tokens.toNumber(),
          };
          expect(prices.input).toBeGreaterThan(0);
          expect(prices.output).toBeGreaterThan(0);
          expect(prices.input_cached_tokens).toBeGreaterThan(0);
          matchedByTierName.set(expectedTierName, prices);
        }
      }

      const standard = matchedByTierName.get("Standard")!;
      const largeContext = matchedByTierName.get("Large Context")!;
      const priority = matchedByTierName.get("Priority")!;
      const priorityLargeContext = matchedByTierName.get(
        "Priority Large Context",
      )!;

      for (const usageType of [
        "input",
        "output",
        "input_cached_tokens",
      ] as const) {
        expect(largeContext[usageType]).toBeGreaterThan(standard[usageType]);
        expect(priority[usageType]).toBeGreaterThan(standard[usageType]);
        expect(priorityLargeContext[usageType]).toBeGreaterThan(
          priority[usageType],
        );
        expect(priorityLargeContext[usageType]).toBeGreaterThan(
          largeContext[usageType],
        );
      }
    },
  );
});
