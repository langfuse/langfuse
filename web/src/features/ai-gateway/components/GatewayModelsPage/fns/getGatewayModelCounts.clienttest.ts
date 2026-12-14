import { describe, expect, it } from "vitest";

import { getGatewayModelCounts } from "./getGatewayModelCounts";

describe("getGatewayModelCounts", () => {
  it("counts discovered models matching active access policies and handles unavailable catalogs", () => {
    expect(
      getGatewayModelCounts(
        [
          {
            connectionId: "conn-a",
            success: true,
            models: ["gpt-4o", "o3-pro"],
          },
          {
            connectionId: "conn-b",
            success: true,
            models: [],
            catalogUnavailable: true,
          },
        ] as Parameters<typeof getGatewayModelCounts>[0],
        [
          { id: "conn-a", name: "openai" },
          { id: "conn-b", name: "bedrock" },
        ],
        [["openai:gpt-4o"]],
      ),
    ).toEqual({ "conn-a": { enabled: 1, total: 2 } });

    expect(
      getGatewayModelCounts(
        [
          {
            connectionId: "conn-b",
            success: true,
            models: [],
            catalogUnavailable: true,
          },
        ] as Parameters<typeof getGatewayModelCounts>[0],
        [{ id: "conn-b", name: "bedrock" }],
        null,
      ),
    ).toEqual({ "conn-b": { enabled: "all" } });
  });
});
