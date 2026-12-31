import { describe, expect, it } from "vitest";

import { summarizeUnpricedUsage } from "@/src/features/ai-gateway/components/GatewayAnalyticsPage/fns/summarizeUnpricedUsage";

describe("summarizeUnpricedUsage", () => {
  it("sums the filtered request and token counts across model groups", () => {
    expect(
      summarizeUnpricedUsage([
        {
          providedModelName: "self-hosted-llama",
          count_count: "12",
          sum_totalTokens: "3400",
        },
        {
          providedModelName: "",
          count_count: 3,
          sum_totalTokens: 600,
        },
        {
          providedModelName: "embedding-without-usage",
          count_count: 5,
          sum_totalTokens: 0,
        },
      ]),
    ).toEqual({
      requests: 15,
      tokens: 4000,
      models: ["self-hosted-llama", "Unknown model"],
    });
  });

  it("reports nothing when the coverage query returns no rows", () => {
    expect(summarizeUnpricedUsage([])).toEqual({
      requests: 0,
      tokens: 0,
      models: [],
    });
  });
});
