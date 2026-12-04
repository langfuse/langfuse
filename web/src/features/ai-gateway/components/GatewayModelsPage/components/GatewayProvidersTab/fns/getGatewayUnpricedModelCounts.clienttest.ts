import { describe, expect, it } from "vitest";

import { getGatewayUnpricedModelCounts } from "./getGatewayUnpricedModelCounts";

describe("getGatewayUnpricedModelCounts", () => {
  it("counts only enabled models without a matching price and excludes billed-cost providers", () => {
    expect(
      getGatewayUnpricedModelCounts(
        [
          {
            connectionId: "all-enabled",
            success: true,
            models: [
              "gpt-4o",
              "chat-latest",
              "codex-auto-review",
              "constructor",
              "toString",
            ],
          },
          {
            connectionId: "restricted",
            success: true,
            models: ["gpt-4o", "chat-latest", "disabled-unpriced"],
          },
          {
            connectionId: "openrouter",
            success: true,
            models: ["unpriced-a", "unpriced-b"],
          },
          {
            connectionId: "vercel",
            success: true,
            models: ["unpriced-c"],
          },
          {
            connectionId: "xai",
            success: true,
            models: ["grok-code-fast-1"],
          },
          {
            connectionId: "failed",
            success: false,
            error: "provider_error",
          },
          {
            connectionId: "unavailable-all",
            success: true,
            models: [],
            catalogUnavailable: true,
          },
        ] as Parameters<typeof getGatewayUnpricedModelCounts>[0],
        [
          { id: "all-enabled", provider: "OPENAI", allowedModels: null },
          {
            id: "restricted",
            provider: "OPENAI",
            allowedModels: ["gpt-4o", "chat-latest"],
          },
          { id: "openrouter", provider: "OPENROUTER", allowedModels: null },
          { id: "vercel", provider: "VERCEL", allowedModels: null },
          { id: "xai", provider: "XAI", allowedModels: null },
          { id: "failed", provider: "OPENAI", allowedModels: null },
          { id: "unavailable-all", provider: "OPENAI", allowedModels: null },
        ],
        {
          "gpt-4o": {
            modelId: "m-gpt-4o",
            prices: { input: 0.0000025, output: 0.00001 },
          },
        },
      ),
    ).toEqual({
      "all-enabled": 4,
      restricted: 1,
    });
  });
});
