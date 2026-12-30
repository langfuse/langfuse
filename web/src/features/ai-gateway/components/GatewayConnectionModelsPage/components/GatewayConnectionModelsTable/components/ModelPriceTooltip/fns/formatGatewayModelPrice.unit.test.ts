import { describe, expect, it } from "vitest";

import { formatGatewayModelPrice } from "./formatGatewayModelPrice";

describe("formatGatewayModelPrice", () => {
  it("formats input and output prices per 1M tokens", () => {
    expect(formatGatewayModelPrice({ input: 0.000002, output: 0.000008 })).toBe(
      "$2.00 / $8.00",
    );
    expect(
      formatGatewayModelPrice({ input: 0.000000075, output: 0.0000003 }),
    ).toBe("$0.075 / $0.30");
    expect(formatGatewayModelPrice({ input: 0, output: 0 })).toBe(
      "$0.00 / $0.00",
    );
  });

  it("handles provider-specific token keys, partial prices, total-only, and custom units", () => {
    expect(
      formatGatewayModelPrice({
        input_tokens: 0.000003,
        output_tokens: 0.000015,
      }),
    ).toBe("$3.00 / $15.00");
    expect(formatGatewayModelPrice({ input: 0.00000125 })).toBe("$1.25 / —");
    expect(formatGatewayModelPrice({ total: 0.00000002 })).toBe("$0.02 total");
    expect(formatGatewayModelPrice({ input_image: 0.04 })).toBe("Custom");
  });
});
