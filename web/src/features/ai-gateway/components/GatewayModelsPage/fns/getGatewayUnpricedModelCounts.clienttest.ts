import { describe, expect, it } from "vitest";

import { getGatewayUnpricedModelCounts } from "./getGatewayUnpricedModelCounts";

describe("getGatewayUnpricedModelCounts", () => {
  it("counts only enabled models without a matching price per connection", () => {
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
          { id: "all-enabled", allowedModels: null },
          { id: "restricted", allowedModels: ["gpt-4o", "chat-latest"] },
          { id: "failed", allowedModels: null },
          { id: "unavailable-all", allowedModels: null },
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
