import { describe, expect, it } from "vitest";

import { getGatewayUnpricedModelCounts } from "./getGatewayUnpricedModelCounts";

describe("getGatewayUnpricedModelCounts", () => {
  it("counts only policy-allowed models without a matching price and excludes billed-cost providers", () => {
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
          { id: "all-enabled", name: "openai-all", provider: "OPENAI" },
          { id: "restricted", name: "openai-restricted", provider: "OPENAI" },
          { id: "openrouter", name: "openrouter", provider: "OPENROUTER" },
          { id: "vercel", name: "vercel", provider: "VERCEL" },
          { id: "xai", name: "xai", provider: "XAI" },
          { id: "failed", name: "failed", provider: "OPENAI" },
          { id: "unavailable-all", name: "unavailable", provider: "OPENAI" },
        ],
        {
          "gpt-4o": {
            modelId: "m-gpt-4o",
            prices: { input: 0.0000025, output: 0.00001 },
          },
        },
        [
          [
            "openai-all:*",
            "openai-restricted:gpt-4o",
            "openai-restricted:chat-latest",
          ],
        ],
      ),
    ).toEqual({
      "all-enabled": 4,
      restricted: 1,
    });
  });
});
