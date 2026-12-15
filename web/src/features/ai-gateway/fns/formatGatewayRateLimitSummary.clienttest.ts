import { describe, expect, it } from "vitest";

import { formatGatewayRateLimitSummary } from "./formatGatewayRateLimitSummary";

const toPlainText = (
  segments: ReturnType<typeof formatGatewayRateLimitSummary>,
) => segments.map((s) => s.text).join("");

describe("formatGatewayRateLimitSummary", () => {
  it("matches the default per-key per-model phrasing", () => {
    const segments = formatGatewayRateLimitSummary({
      callerScope: "per_api_key",
      modelScope: "per_model",
      requestsPerMinute: 120,
      modelPatterns: [],
    });

    expect(toPlainText(segments)).toBe(
      "Each API key can send 120 requests per minute to each model, across all models.",
    );
    expect(segments.filter((s) => s.bold).map((s) => s.text)).toEqual([
      "Each API key",
      "120 requests per minute",
      "each model",
    ]);
  });

  it("handles singular request, shared scopes, and model patterns", () => {
    expect(
      toPlainText(
        formatGatewayRateLimitSummary({
          callerScope: "shared",
          modelScope: "shared",
          requestsPerMinute: 1,
          modelPatterns: [],
        }),
      ),
    ).toBe(
      "Everyone together can send 1 request per minute across all models together.",
    );

    expect(
      toPlainText(
        formatGatewayRateLimitSummary({
          callerScope: "per_group",
          modelScope: "per_connection",
          requestsPerMinute: 1000,
          modelPatterns: ["openai:*", "-*opus*", "anthropic:*"],
        }),
      ),
    ).toBe(
      "Each group can send 1,000 requests per minute to each connection, for models matching openai:*, -*opus* (+1 more).",
    );
  });
});
